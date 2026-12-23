package com.goread.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionCookieTest {
    private val token = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCd"

    @Test
    fun extractsOnlyTheGoReadSessionCookie() {
        val headers = listOf(
            "other=value; Path=/",
            "goread_session=$token; Path=/; HttpOnly; SameSite=Lax",
            "another=thing; Path=/",
        )
        assertEquals(token, SessionCookie.extract(headers))
        assertNull(SessionCookie.extract(listOf("other=value; Path=/")))
        assertNull(SessionCookie.extract(listOf("goread_session=too-short; Path=/")))
        // A cleared cookie value must never be accepted as a session token.
        assertNull(SessionCookie.extract(listOf("goread_session=; Path=/; Max-Age=0")))
    }

    @Test
    fun buildsCookieWithSecurityAttributes() {
        val insecure = SessionCookie.cookieValue(token, secure = false)
        assertEquals(
            "goread_session=$token; Path=/; HttpOnly; SameSite=Lax",
            insecure,
        )
        assertFalse(insecure.contains("Secure"))
        val secure = SessionCookie.cookieValue(token, secure = true)
        assertTrue(secure.endsWith("; Secure"))
        assertTrue(secure.contains("HttpOnly"))
        assertTrue(secure.contains("SameSite=Lax"))
    }
}
