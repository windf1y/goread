package com.goread.app

import java.net.URI
import java.net.URLDecoder

/**
 * Payload of the QR shown by the web pairing dialog:
 *
 *   goread://pair?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM
 *
 * The server is carried in the QR so the app does not need a preconfigured
 * address in order to pair. Both values are validated again before a network
 * request is attempted.
 */
data class PairingPayload(val serverUrl: String, val code: String) {
    companion object {
        fun parse(raw: String): PairingPayload? {
            val uri = try {
                URI(raw.trim())
            } catch (_: Exception) {
                return null
            }
            if (!"goread".equals(uri.scheme, ignoreCase = true)) return null
            if (!"pair".equals(uri.host, ignoreCase = true)) return null
            if (uri.rawUserInfo != null) return null
            val path = uri.rawPath ?: ""
            if (path.isNotEmpty() && path != "/") return null
            val params = parseQuery(uri.rawQuery ?: return null) ?: return null
            val server = ServerAddress.normalize(params["server"] ?: return null) ?: return null
            val code = PairingCode.normalize(params["code"] ?: return null) ?: return null
            return PairingPayload(server, code)
        }

        private fun parseQuery(query: String): Map<String, String>? {
            val values = mutableMapOf<String, String>()
            for (part in query.split('&')) {
                if (part.isEmpty()) continue
                val equals = part.indexOf('=')
                val rawKey = if (equals >= 0) part.substring(0, equals) else part
                val rawValue = if (equals >= 0) part.substring(equals + 1) else ""
                try {
                    val key = URLDecoder.decode(rawKey, "UTF-8")
                    val value = URLDecoder.decode(rawValue, "UTF-8")
                    values[key] = value
                } catch (_: Exception) {
                    return null
                }
            }
            return values
        }
    }
}
