package pl.jakubokruszek.flipwatcher.geckopoc

import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

/** Fixed Manager origin only. No redirects, browser cookies, source responses or logs. */
object WatcherUpload {
    @Volatile internal var nativeFixtureMode=false
    class HttpFailure(val status:Int):Exception("WATCHER_HTTP_$status")
    data class CleanupPlan(val before:String,val token:String,val total:Int,val protectedCount:Int,val reports:Int,val applied:Boolean)
    internal fun cleanupPlan(body:JSONObject,before:String,apply:Boolean):CleanupPlan {
        require(body.optBoolean("ok")&&body.getString("before")==before&&body.getBoolean("applied")==apply)
        val token=body.getString("token");require(token.matches(Regex("[a-f0-9]{32}")))
        fun count(key:String)=body.getInt(key).also{require(it>=0)}
        return CleanupPlan(before,token,count("total"),count("protectedCount"),count("reports"),apply)
    }
    fun cleanup(credentials:WatcherLink.Credentials,source:String?,before:Long,expected:CleanupPlan?=null):CleanupPlan {
        val instant=java.time.Instant.ofEpochMilli(before).toString().let{java.time.format.DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(java.time.Instant.parse(it))}
        require(before>0&&before<=System.currentTimeMillis())
        if(source!=null)require(source.matches(Regex("(?:profile:[0-9]{5,30}|[A-Za-z0-9_.-]{1,100})")))
        val apply=expected!=null
        if(expected!=null)require(expected.before==instant&&!expected.applied)
        val base=WatcherLink.ORIGIN+"/api/collector/facebook/mobile/history"
        val query="?before="+java.net.URLEncoder.encode(instant,"UTF-8")+(source?.let{"&source="+java.net.URLEncoder.encode(it,"UTF-8")}?:"")
        val connection=URL(base+if(apply)""else query).openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects=false;connection.connectTimeout=10_000;connection.readTimeout=120_000;connection.useCaches=false
            connection.requestMethod=if(apply)"DELETE"else"GET"
            connection.setRequestProperty("Authorization","Bearer "+credentials.token)
            connection.setRequestProperty("X-Watcher-Version",BuildConfig.VERSION_NAME)
            if(apply){
                val body=JSONObject().put("before",instant).put("token",checkNotNull(expected).token).apply{if(source!=null)put("source",source)}.toString().toByteArray(Charsets.UTF_8)
                connection.doOutput=true;connection.setRequestProperty("Content-Type","application/json");connection.setFixedLengthStreamingMode(body.size);connection.outputStream.use{it.write(body)}
            }
            if(connection.responseCode!=200)throw HttpFailure(connection.responseCode)
            val bytes=connection.inputStream.use{input->val out=java.io.ByteArrayOutputStream();val buffer=ByteArray(4096);while(true){val n=input.read(buffer);if(n<0)break;require(out.size()+n<=2*1024*1024);out.write(buffer,0,n)};out.toByteArray()}
            return cleanupPlan(JSONObject(String(bytes,Charsets.UTF_8)),instant,apply).also{if(expected!=null)require(it.token==expected.token&&it.total==expected.total&&it.protectedCount==expected.protectedCount)}
        }finally{connection.disconnect()}
    }
    data class CleanupEvent(val id:Long,val source:String?,val before:Long,val includeUnknown:Boolean=false)
    internal fun cleanupEvents(body:JSONObject,after:Long,now:Long=System.currentTimeMillis()):List<CleanupEvent> {
        require(body.optBoolean("ok"));val rows=body.getJSONArray("events");require(rows.length()<=100)
        var previous=after
        return (0 until rows.length()).map{i->val row=rows.getJSONObject(i);val id=row.getLong("id");require(id>previous);previous=id
            val source=if(row.isNull("source_id"))null else row.getString("source_id").also{require(it.matches(Regex("(?:profile:[0-9]{5,30}|[A-Za-z0-9_.-]{1,100})")))}
            val before=java.time.Instant.parse(row.getString("before_at")).toEpochMilli();require(before in 1..now)
            CleanupEvent(id,source,before,if(row.has("include_unknown"))row.getBoolean("include_unknown")else false)
        }
    }
    fun historyChanges(credentials:WatcherLink.Credentials,after:Long):List<CleanupEvent>{
        require(after>=0)
        val connection=URL(WatcherLink.ORIGIN+"/api/collector/facebook/mobile/history?changes=1&after=$after").openConnection() as HttpsURLConnection
        try{
            connection.instanceFollowRedirects=false;connection.connectTimeout=3_000;connection.readTimeout=8_000;connection.useCaches=false
            connection.setRequestProperty("Authorization","Bearer "+credentials.token)
            if(connection.responseCode!=200)throw HttpFailure(connection.responseCode)
            val bytes=connection.inputStream.use{input->val out=java.io.ByteArrayOutputStream();val buffer=ByteArray(4096);while(true){val n=input.read(buffer);if(n<0)break;require(out.size()+n<=65536);out.write(buffer,0,n)};out.toByteArray()}
            return cleanupEvents(JSONObject(String(bytes,Charsets.UTF_8)),after)
        }finally{connection.disconnect()}
    }
    fun report(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item){
        val connection=URL(WatcherLink.ORIGIN+"/api/collector/facebook/mobile/scan").openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects=false;connection.connectTimeout=3_000;connection.readTimeout=5_000
            connection.requestMethod="POST";connection.doOutput=true;connection.useCaches=false
            connection.setRequestProperty("Authorization","Bearer "+credentials.token)
            connection.setRequestProperty("Content-Type","application/json")
            connection.setRequestProperty("X-Watcher-Version",BuildConfig.VERSION_NAME)
            val bytes=item.body.toByteArray(Charsets.UTF_8);require(bytes.size<=65536)
            connection.setFixedLengthStreamingMode(bytes.size);connection.outputStream.use{it.write(bytes)}
            if(connection.responseCode!=200)throw HttpFailure(connection.responseCode)
            val body=connection.inputStream.use{input->val out=java.io.ByteArrayOutputStream();val buffer=ByteArray(1024);while(true){val n=input.read(buffer);if(n<0)break;require(out.size()+n<=4096);out.write(buffer,0,n)};out.toByteArray()}
            require(JSONObject(String(body,Charsets.UTF_8)).getString("batchId")==item.id)
        }finally{connection.disconnect()}
    }
    fun send(credentials:WatcherLink.Credentials,item:WatcherOutbox.Item):String {
        val connection=URL(WatcherLink.ORIGIN+"/api/collector/facebook/mobile").openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects=false;connection.connectTimeout=10_000;connection.readTimeout=30_000
            connection.requestMethod="POST";connection.doOutput=true;connection.useCaches=false
            connection.setRequestProperty("Authorization","Bearer "+credentials.token)
            connection.setRequestProperty("Content-Type","application/json")
            connection.setRequestProperty("Idempotency-Key",item.id)
            connection.setRequestProperty("X-Watcher-Version",BuildConfig.VERSION_NAME)
            val bytes=item.body.toByteArray(Charsets.UTF_8);require(bytes.size<=512*1024)
            connection.setFixedLengthStreamingMode(bytes.size);connection.outputStream.use{it.write(bytes)}
            val status=connection.responseCode
            if(status !in setOf(200,201))throw HttpFailure(status)
            val response=connection.inputStream.use{input->
                val out=java.io.ByteArrayOutputStream();val buffer=ByteArray(4096)
                while(true){val n=input.read(buffer);if(n<0)break;check(out.size()+n<=16384);out.write(buffer,0,n)}
                JSONObject(out.toString("UTF-8"))
            }
            require(response.getString("idempotencyKey")==item.id)
            val listing=response.getString("listingId");require(java.util.UUID.fromString(listing).toString()==listing)
            require(response.getString("status") in setOf("created","updated","duplicate"))
            return listing
        }finally{connection.disconnect()}
    }
}
