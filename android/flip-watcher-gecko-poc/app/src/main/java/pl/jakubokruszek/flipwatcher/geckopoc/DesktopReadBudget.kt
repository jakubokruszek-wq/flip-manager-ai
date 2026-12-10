package pl.jakubokruszek.flipwatcher.geckopoc

/** Optional extraction must leave time for a reply inside the original trial. */
internal object DesktopReadBudget {
    const val DELIVERY_RESERVE_MS=8_000
    fun readMs(remainingMs:Int,automatic:Boolean):Int =
        if(automatic)(remainingMs-DELIVERY_RESERVE_MS).coerceAtLeast(0) else remainingMs.coerceAtLeast(0)
}
