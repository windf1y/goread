package com.goread.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingCodeTest {
    @Test
    fun acceptsLowercaseSpacesAndMissingDashes() {
        assertEquals("ABCD-EFGH-JKLM", PairingCode.normalize("abcd efgh jklm"))
        assertEquals("ABCD-EFGH-JKLM", PairingCode.normalize(" ABCD-EFGH-JKLM "))
        assertEquals("2345-6789-ABCD", PairingCode.normalize("23456789abcd"))
    }

    @Test
    fun rejectsWrongLengthAndAmbiguousCharacters() {
        listOf(
            "",
            "ABCD-EFGH-JKL",
            "ABCD-EFGH-JKLMN",
            "ABCD-EFGH-JK1M",
            "ABCD-EFGH-JK0M",
            "ABCD-EFGH-JKIM",
            "ABCD-EFGH-JKOM",
            "ABCD-EFGH-JKL!",
        ).forEach { value -> assertNull("expected rejection: $value", PairingCode.normalize(value)) }
    }

    @Test
    fun typingFormatterFiltersAndGroupsCharacters() {
        assertEquals("ABCD-EFGH-JKLM", PairingCode.formatTyping("abcd efgh jklm"))
        assertEquals("2345-6789-ABCD", PairingCode.formatTyping("23456789abcdEXTRA"))
        assertEquals("ABCD", PairingCode.formatTyping("a0b1cIdO"))
        assertEquals("", PairingCode.formatTyping("0011IIOO"))
    }
}
