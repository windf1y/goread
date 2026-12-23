package com.goread.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingPayloadTest {
    @Test
    fun parsesPayloadBuiltByTheWebDialog() {
        // Exactly what encodeURIComponent + buildPairingUri produce in src/pairing.ts.
        val raw = "goread://pair?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM"
        val payload = PairingPayload.parse(raw)
        assertEquals("https://reader.example.com", payload?.serverUrl)
        assertEquals("ABCD-EFGH-JKLM", payload?.code)
    }

    @Test
    fun parsesLanHttpUrlsAndLenientCodes() {
        val raw = "goread://pair?server=http%3A%2F%2F192.168.1.8%3A8787%2F&code=abcd%20efgh%20jklm"
        val payload = PairingPayload.parse(raw)
        assertEquals("http://192.168.1.8:8787", payload?.serverUrl)
        assertEquals("ABCD-EFGH-JKLM", payload?.code)
        assertEquals(
            "https://reader.example.com",
            PairingPayload.parse("goread://pair?server=https%3A%2F%2FREADER.EXAMPLE.COM%2F&code=ABCD-EFGH-JKLM")?.serverUrl,
        )
    }

    @Test
    fun rejectsForeignSchemesHostsPathsAndMissingParts() {
        listOf(
            "",
            "https://reader.example.com/pair?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM",
            "goread://login?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM",
            "goread://pair/other?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM",
            "goread://pair?code=ABCD-EFGH-JKLM",
            "goread://pair?server=https%3A%2F%2Freader.example.com",
            "goread://pair?server=ftp%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM",
            "goread://pair?server=https%3A%2F%2Freader.example.com%2Fsub&code=ABCD-EFGH-JKLM",
            "goread://pair?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JK1M",
            "goread://pair?server=https%3A%2F%2Freader.example.com&code=short",
            "goread://pair?server=%ZZ&code=ABCD-EFGH-JKLM",
            "just some text",
        ).forEach { value -> assertNull("expected rejection: $value", PairingPayload.parse(value)) }
    }
}
