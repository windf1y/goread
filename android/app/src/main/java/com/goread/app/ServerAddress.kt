package com.goread.app

import java.net.URI
import java.util.Locale

/**
 * The GoRead web client is served from the root of its origin, so the Android
 * app stores and uses a canonical origin (`scheme://host[:port]`) only.
 */
object ServerAddress {
    fun normalize(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.length > 300) return null
        if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) return null
        return try {
            val uri = URI(trimmed)
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
            if (scheme != "http" && scheme != "https") return null
            if (uri.rawUserInfo != null) return null
            if (uri.rawQuery != null || uri.rawFragment != null) return null
            val path = uri.rawPath ?: ""
            if (path.isNotEmpty() && path != "/") return null
            val host = uri.host?.lowercase(Locale.ROOT)?.takeIf { it.isNotBlank() } ?: return null
            val port = uri.port
            if (port == 0 || port > 65535) return null
            val defaultPort =
                (scheme == "http" && port == 80) ||
                    (scheme == "https" && port == 443) ||
                    port == -1
            buildString {
                append(scheme).append("://").append(host)
                if (!defaultPort) append(':').append(port)
            }
        } catch (_: Exception) {
            null
        }
    }
}
