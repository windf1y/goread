package com.goread.app

import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class ReleaseInfo(
    val version: String,
    val tagName: String,
    val downloadUrl: String,
    val releasePageUrl: String,
    val notes: String,
)

sealed class UpdateCheckResult {
    data class Available(val release: ReleaseInfo) : UpdateCheckResult()
    data object UpToDate : UpdateCheckResult()
    data object Skipped : UpdateCheckResult()
    data object Error : UpdateCheckResult()
}

/**
 * Lightweight, zero-dependency GitHub Releases update checker for sideloaded APKs.
 * Only checks `releases/latest`, respects a 6-hour throttle and per-version skip.
 */
object UpdateChecker {
    private const val REPO_LATEST_URL = "https://api.github.com/repos/windf1y/goread/releases/latest"
    private const val PREF_LAST_CHECK_MS = "update_last_check_ms"
    private const val PREF_SKIPPED_VERSION = "update_skipped_version"
    private const val CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L
    private const val TIMEOUT_MS = 6_000

    fun extractTagVersion(tagName: String): String {
        return tagName.trim()
            .removePrefix("android-v")
            .removePrefix("android-")
            .removePrefix("v")
            .removeSuffix("-debug")
            .trim()
    }

    /**
     * Returns > 0 if [remote] is newer than [current], 0 if equal, < 0 if older.
     */
    fun compareVersions(remote: String, current: String): Int {
        val rParts = extractTagVersion(remote).split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
        val cParts = extractTagVersion(current).split('.').map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
        val len = maxOf(rParts.size, cParts.size)
        for (i in 0 until len) {
            val r = rParts.getOrElse(i) { 0 }
            val c = cParts.getOrElse(i) { 0 }
            if (r != c) return r.compareTo(c)
        }
        return 0
    }

    fun shouldCheckNow(prefs: SharedPreferences, nowMs: Long = System.currentTimeMillis()): Boolean {
        val last = prefs.getLong(PREF_LAST_CHECK_MS, 0L)
        return nowMs - last >= CHECK_INTERVAL_MS || nowMs < last
    }

    fun skipVersion(prefs: SharedPreferences, version: String) {
        prefs.edit().putString(PREF_SKIPPED_VERSION, extractTagVersion(version)).apply()
    }

    suspend fun checkForUpdateResult(
        prefs: SharedPreferences,
        currentVersion: String,
        force: Boolean = false,
    ): UpdateCheckResult = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        if (!force && !shouldCheckNow(prefs, now)) return@withContext UpdateCheckResult.Skipped

        val release = fetchLatestRelease() ?: return@withContext UpdateCheckResult.Error
        prefs.edit().putLong(PREF_LAST_CHECK_MS, now).apply()

        val skipped = prefs.getString(PREF_SKIPPED_VERSION, null)
        if (!force && skipped != null && compareVersions(release.version, skipped) <= 0) {
            return@withContext UpdateCheckResult.Skipped
        }

        if (compareVersions(release.version, currentVersion) > 0) {
            UpdateCheckResult.Available(release)
        } else {
            UpdateCheckResult.UpToDate
        }
    }

    suspend fun checkForUpdate(
        prefs: SharedPreferences,
        currentVersion: String,
        force: Boolean = false,
    ): ReleaseInfo? {
        return (checkForUpdateResult(prefs, currentVersion, force) as? UpdateCheckResult.Available)?.release
    }

    private fun fetchLatestRelease(): ReleaseInfo? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(REPO_LATEST_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("User-Agent", "GoRead-Android/${BuildConfig.VERSION_NAME}")
            }
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            val tag = json.optString("tag_name").trim()
            if (tag.isEmpty()) return null
            val version = extractTagVersion(tag)
            if (version.isEmpty()) return null

            val htmlUrl = json.optString("html_url").trim()
            var apkUrl = ""
            val assets = json.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val asset = assets.optJSONObject(i) ?: continue
                    val name = asset.optString("name")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        apkUrl = asset.optString("browser_download_url").trim()
                        break
                    }
                }
            }
            val downloadUrl = apkUrl.ifEmpty { htmlUrl }
            if (!downloadUrl.startsWith("https://")) return null

            val notes = json.optString("body").trim().lineSequence()
                .filter { it.isNotBlank() }
                .take(4)
                .joinToString("\n")
                .take(240)

            ReleaseInfo(
                version = version,
                tagName = tag,
                downloadUrl = downloadUrl,
                releasePageUrl = htmlUrl,
                notes = notes,
            )
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}
