package com.goread.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateCheckerTest {
    @Test
    fun extractsVersionFromReleaseTags() {
        assertEquals("1.0.5", UpdateChecker.extractTagVersion("android-v1.0.5"))
        assertEquals("1.0.5", UpdateChecker.extractTagVersion("v1.0.5"))
        assertEquals("1.0.5", UpdateChecker.extractTagVersion("1.0.5-debug"))
    }

    @Test
    fun comparesSemanticVersions() {
        assertTrue(UpdateChecker.compareVersions("android-v1.0.5", "1.0.4") > 0)
        assertTrue(UpdateChecker.compareVersions("android-v1.1.0", "1.0.9") > 0)
        assertTrue(UpdateChecker.compareVersions("android-v2.0.0", "1.9.9") > 0)
        assertEquals(0, UpdateChecker.compareVersions("android-v1.0.4", "1.0.4-debug"))
        assertTrue(UpdateChecker.compareVersions("android-v1.0.3", "1.0.4") < 0)
    }
}
