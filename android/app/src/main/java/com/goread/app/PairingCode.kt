package com.goread.app

import java.util.Locale

/**
 * 12 characters from a 32-character alphabet, grouped 4-4-4. The alphabet
 * excludes 0/O and 1/I so a code can be read off a screen and typed reliably.
 * This must stay in sync with server/auth.ts.
 */
object PairingCode {
    private const val ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    private const val LENGTH = 12

    /** Lenient parser for pasted/manual input: lowercase, spaces and missing dashes are fine. */
    fun normalize(raw: String): String? {
        val compact = StringBuilder()
        for (character in raw.trim().uppercase(Locale.ROOT)) {
            if (character == '-' || character.isWhitespace()) continue
            if (ALPHABET.indexOf(character) < 0) return null
            compact.append(character)
        }
        if (compact.length != LENGTH) return null
        return format(compact.toString())
    }

    /** Formats an already filtered 12-character compact code. */
    fun format(compact: String): String = compact.chunked(4).joinToString("-")

    /** Used by the manual input watcher: filters invalid symbols and inserts hyphens. */
    fun formatTyping(raw: String): String {
        val letters = raw.uppercase(Locale.ROOT).filter { ALPHABET.indexOf(it) >= 0 }.take(LENGTH)
        return letters.chunked(4).joinToString("-")
    }
}
