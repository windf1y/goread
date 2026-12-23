package com.goread.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLEncoder
import java.net.UnknownHostException
import javax.net.ssl.SSLException

sealed interface ApiOutcome<out T> {
    data class Success<T>(val value: T) : ApiOutcome<T>
    /** `code` is either a stable server error or one of the local ERR_* transport codes. */
    data class Failure(val code: String?, val message: String = "", val status: Int? = null) : ApiOutcome<Nothing>
}

data class VerifiedAccess(
    val token: String?,
    val expiresAt: String?,
    /** False when the server was explicitly started with GOREAD_AUTH=off. */
    val authEnabled: Boolean,
)

/**
 * Small HttpURLConnection client for the two unauthenticated verification
 * endpoints. No cookie jar is kept here: the caller injects the returned token
 * into WebView's CookieManager and the platform-encrypted token store.
 */
class ApiClient(private val deviceNameProvider: () -> String) {
    private sealed interface HttpOutcome {
        data class Response(val status: Int, val body: String, val setCookies: List<String>) : HttpOutcome
        data class Error(
            val code: String,
            val status: Int? = null,
            val location: String? = null,
        ) : HttpOutcome
    }

    suspend fun verifyPassphrase(server: String, passphrase: String): ApiOutcome<VerifiedAccess> =
        withContext(Dispatchers.IO) {
            val payload = JSONObject().put("password", passphrase)
            when (val result = postJson(server, "/api/auth/login", payload)) {
                is HttpOutcome.Error -> ApiOutcome.Failure(result.code, status = result.status)
                is HttpOutcome.Response -> parseSessionResponse(result, tokenInBody = false)
            }
        }

    suspend fun claimPairing(server: String, code: String): ApiOutcome<VerifiedAccess> =
        withContext(Dispatchers.IO) {
            val normalized = PairingCode.normalize(code)
                ?: return@withContext ApiOutcome.Failure("INVALID_CODE")
            val payload = JSONObject()
                .put("code", normalized)
                .put("deviceName", deviceNameProvider())
            when (val result = postJson(server, "/api/auth/pair/claim", payload)) {
                is HttpOutcome.Error -> ApiOutcome.Failure(result.code, status = result.status)
                is HttpOutcome.Response -> parseSessionResponse(result, tokenInBody = true)
            }
        }

    private fun parseSessionResponse(result: HttpOutcome.Response, tokenInBody: Boolean): ApiOutcome<VerifiedAccess> {
        val body = try {
            JSONObject(result.body.ifBlank { "{}" })
        } catch (_: Exception) {
            null
        }
        if (result.status in 200..299) {
            if (body == null) return ApiOutcome.Failure("INVALID_RESPONSE", status = result.status)
            val authEnabled = if (body.has("authEnabled")) body.optBoolean("authEnabled", true) else true
            val token = when {
                !authEnabled -> null
                tokenInBody -> body.optString("token").takeIf { TOKEN_VALUE.matches(it) }
                else -> SessionCookie.extract(result.setCookies)
            }
            if (authEnabled && token == null) {
                return ApiOutcome.Failure("INVALID_RESPONSE", status = result.status)
            }
            return ApiOutcome.Success(
                VerifiedAccess(
                    token = token,
                    expiresAt = body.optString("expiresAt").takeIf { it.isNotBlank() },
                    authEnabled = authEnabled,
                ),
            )
        }
        val code = body?.optString("error")?.takeIf { it.isNotBlank() }
        val message = body?.optString("message").orEmpty()
        return ApiOutcome.Failure(code, message, result.status)
    }

    private fun postJson(server: String, path: String, payload: JSONObject): HttpOutcome {
        var connection: HttpURLConnection? = null
        return try {
            val bytes = payload.toString().toByteArray(Charsets.UTF_8)
            connection = (URL(server + path).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 15_000
                instanceFollowRedirects = false
                useCaches = false
                doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty(
                    "X-Device-Name",
                    URLEncoder.encode(deviceNameProvider(), Charsets.UTF_8.name()).replace("+", "%20"),
                )
                setFixedLengthStreamingMode(bytes.size)
            }
            connection.outputStream.use { it.write(bytes) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status in 300..399) {
                return HttpOutcome.Error("ERR_REDIRECT", status, connection.getHeaderField("Location"))
            }
            HttpOutcome.Response(status, body, headerValues(connection, "Set-Cookie"))
        } catch (_: UnknownHostException) {
            HttpOutcome.Error("ERR_HOST")
        } catch (_: ConnectException) {
            HttpOutcome.Error("ERR_CONNECT")
        } catch (_: SocketTimeoutException) {
            HttpOutcome.Error("ERR_TIMEOUT")
        } catch (_: SSLException) {
            HttpOutcome.Error("ERR_SSL")
        } catch (_: IOException) {
            HttpOutcome.Error("ERR_IO")
        } catch (_: Exception) {
            HttpOutcome.Error("ERR_UNKNOWN")
        } finally {
            connection?.disconnect()
        }
    }

    private fun headerValues(connection: HttpURLConnection, name: String): List<String> {
        val values = mutableListOf<String>()
        for ((key, headerValues) in connection.headerFields) {
            if (key != null && key.equals(name, ignoreCase = true)) values.addAll(headerValues)
        }
        return values
    }

    companion object {
        private val TOKEN_VALUE = Regex("^[A-Za-z0-9_-]{32,128}$")
    }
}
