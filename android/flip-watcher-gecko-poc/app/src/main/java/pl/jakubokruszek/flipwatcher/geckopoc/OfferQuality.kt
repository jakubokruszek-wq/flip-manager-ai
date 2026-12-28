package pl.jakubokruszek.flipwatcher.geckopoc

/** Confirmed sale evidence: preserved own text or a stored image, including text posters. */
object OfferQuality {
    // The presentation filter requires numeric details. Delivery only needs
    // confirmed sale intent and evidence, checked by reason() in the outbox.
    fun queueCandidate(row:DesktopRow)=confirmedSale(row)||DesktopSummary.eligible(row)||DesktopPresentation.reviewable(row)
    fun confirmedSale(row:DesktopRow)=row.intent=="SELL_PROPERTY"&&row.usable&&row.qualification in setOf("CLASSIFIER","CANDIDATE","MISSING_FIELDS")
    fun reason(row:DesktopRow,storedPhotos:Int,postText:String?=null):String?=when {
        !confirmedSale(row)->"SALE_NOT_CONFIRMED"
        storedPhotos<1&&((postText?.trim()?.length?:0)<25||(postText?.length?:0)>12000)->"PHOTO_REQUIRED"
        else->null
    }
}
