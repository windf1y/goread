package com.goread.app

import android.content.Context
import android.util.AttributeSet
import android.widget.LinearLayout

/**
 * A LinearLayout that caps its measured width. Used so the access-verification
 * card stays a comfortable reading width on tablets while filling phones.
 */
class MaxWidthLinearLayout @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : LinearLayout(context, attrs) {
    var maxWidthPx: Int = Int.MAX_VALUE

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val mode = MeasureSpec.getMode(widthMeasureSpec)
        val size = MeasureSpec.getSize(widthMeasureSpec)
        val capped = if (mode == MeasureSpec.UNSPECIFIED) widthMeasureSpec else {
            MeasureSpec.makeMeasureSpec(minOf(size, maxWidthPx), MeasureSpec.AT_MOST)
        }
        super.onMeasure(capped, heightMeasureSpec)
    }
}
