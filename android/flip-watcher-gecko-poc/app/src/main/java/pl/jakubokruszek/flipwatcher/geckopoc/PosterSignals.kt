package pl.jakubokruszek.flipwatcher.geckopoc

/** Transient facts from one bound crop. Never infer a sale, price or phone number. */
internal data class PosterSignals(val area:Double?,val rooms:Int?,val score:Int) {
    companion object {
        private val surface=Regex("""(?<![\d.,])(\d{1,3}(?:[.,]\s*\d{1,2})?)\s*m\s*[²2](?!\d)""")
        private val room=Regex("""(?<!\d)([1-9])\s*[-–—]?\s*(?:pokoj(?:e|owe|owy|owa|ów|ow)|pokój|pokoj|pok\.)(?!\p{L})""")
        private val contact=Regex("""(?<!\d)(?:\+48[ .-]*)?[4-8]\d{2}[ .-]*\d{3}[ .-]*\d{3}(?!\d)""")
        private val address=Regex("""\b\p{L}{4,}\s+\d{1,3}[a-z]?(?:/\d+)?\s*(?:$|\n)""")
        private val negative=Regex("""wynaj|najem|do najmu|szukam|kupię|kupie\b|poszukuj|zamienię|sprzedane|nieaktualne|zarezerwow""")
        private val sale=Regex("""\b(?:sprzedam|na sprzeda[żz]|sprzeda[żz] mieszkania)\b""")
        fun read(raw:String):PosterSignals?{
            val text=raw.take(12000).lowercase().replace('\u00a0',' ')
            if(negative.containsMatchIn(text))return null
            val areas=surface.findAll(text).mapNotNull{it.groupValues[1].replace(Regex("""\s"""),"").replace(',','.').toDoubleOrNull()}.distinct().toList()
            val rooms=room.findAll(text).map{it.groupValues[1].toInt()}.distinct().toList()
            val a=areas.singleOrNull()?.takeIf{it in 10.0..500.0}
            val r=rooms.singleOrNull()
            if(a==null&&r==null)return null
            val score=(if(a!=null)3 else 0)+(if(r!=null)3 else 0)+(if(contact.containsMatchIn(text))2 else 0)+
                (if(address.containsMatchIn(text))1 else 0)+(if(sale.containsMatchIn(text))4 else 0)
            return if(score>=5)PosterSignals(a,r,score) else null
        }
    }

    fun completeConfirmed(row:DesktopRow):DesktopRow {
        if(!OfferQuality.confirmedSale(row)||area==null||rooms==null)return row
        if(row.area!=null&&kotlin.math.abs(row.area-area)>0.05||row.rooms!=null&&row.rooms!=rooms)return row
        return row.copy(area=row.area?:area,rooms=row.rooms?:rooms)
    }
}
