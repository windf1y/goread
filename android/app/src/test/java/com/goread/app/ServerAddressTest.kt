package com.goread.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerAddressTest {
    @Test
    fun normalizesHttpAndHttpsOrigins() {
        assertEquals("http://192.168.1.8:8787", ServerAddress.normalize("  HTTP://192.168.1.8:8787/  "))
        assertEquals("https://reader.example.com", ServerAddress.normalize("https://reader.example.com:443/"))
        assertEquals("http://reader.example.com", ServerAddress.normalize("http://reader.example.com:80"))
        assertEquals("https://reader.example.com:8443", ServerAddress.normalize("https://reader.example.com:8443"))
        assertEquals("http://[::1]:8787", ServerAddress.normalize("http://[::1]:8787/"))
    }

    @Test
    fun rejectsUnsupportedOrNonOriginUrls() {
        listOf(
            "",
            "reader.example.com",
            "192.168.1.8:8787",
            "ftp://reader.example.com",
            "javascript:alert(1)",
            "http://user:pass@reader.example.com",
            "https://reader.example.com/goread",
            "https://reader.example.com/?source=app",
            "https://reader.example.com/#/read/123",
            "http://example.com:0",
            "http://example.com:70000",
            "http://example.com:abc",
            "https://",
            "http://exa mple.com",
        ).forEach { value ->
            assertNull("expected rejection: $value", ServerAddress.normalize(value))
        }
    }
}
