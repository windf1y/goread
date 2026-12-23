package com.goread.app

/** Helpers for the web session cookie shared by the API client and WebView. */
object SessionCookie {
    const val NAME = "goread_session"
    private val TOKEN_VALUE = Regex("^[A-Za-z0-9_-]{32,128}$")

    /** Reads `goread_session=...` from all Set-Cookie headers of a login response. */
    fun extract(setCookieHeaders: Collection<String>): String? {
        for (header in setCookieHeaders) {
            val firstPart = header.substringBefore(';').trim()
            val equals = firstPart.indexOf('=')
            if (equals <= 0) continue
            if (firstPart.substring(0, equals).trim() != NAME) continue
            val value = firstPart.substring(equals + 1).trim()
            if (TOKEN_VALUE.matches(value)) return value
        }
        return null
    }

    /** Value suitable for Android CookieManager.setCookie(serverUrl, value). */
    fun cookieValue(token: String, secure: Boolean): String {
        val base = "$NAME=$token; Path=/; HttpOnly; SameSite=Lax"
        return if (secure) "$base; Secure" else base
    }
}
