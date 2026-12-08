package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.os.Bundle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID

/** Session snapshots stay in same-UID Binder/memory and the two private Gecko profiles.
 * They are never put in WorkManager Data, SharedPreferences, outbox, diagnostics or HTTP. */
internal class WatcherSessionSync(private val context:Context) {
    private var base:String?=null
    fun invalidate(){base=null}
    suspend fun start() {
        check(WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
        val snapshot=WatcherProcess.call(context,"sessionRead")
        check(snapshot.getBoolean("ok")){"SESSION_SYNC_FAILED"}
        val raw=checked(checkNotNull(snapshot.getString("snapshot")))
        check(identity(raw)!=null){"LOGIN_REQUIRED"}
        write(context,raw)
        base=snapshot.getString("revision")
    }
    suspend fun ensure(){if(base==null)start()}
    suspend fun flush() {
        val expected=base?:return
        val raw=read(context)
        val result=WatcherProcess.call(context,"sessionWrite",Bundle().apply{putString("snapshot",raw);putString("revision",expected)})
        base=if(result.getBoolean("ok"))result.getString("revision")else null
    }
    companion object {
        private val hostLock=Mutex()
        private fun checked(raw:String):String = try{require(raw.length<=65536);require(JSONArray(raw).length()<=128);raw}catch(_:Exception){error("SESSION_SYNC_FAILED")}
        private fun value(raw:String,name:String):String? {
            val a=JSONArray(raw)
            return (0 until a.length()).map{a.getJSONObject(it)}.firstOrNull{it.optString("name")==name&&it.optString("domain").removePrefix(".")=="facebook.com"&&it.optString("path")=="/"}?.optString("value")
        }
        private fun identity(raw:String)=value(raw,"c_user")?.takeIf{it.matches(Regex("[0-9]{1,30}"))}
        private fun revision(raw:String)=MessageDigest.getInstance("SHA-256").digest(raw.toByteArray()).joinToString(""){"%02x".format(it)}
        private suspend fun command(context:Context,type:String,raw:String?=null):JSONObject=withContext(Dispatchers.Main){
            try {
                GeckoHost.collectorExtension(context)
                check(GeckoHost.background.awaitPort(8000))
                val nonce=UUID.randomUUID().toString()
                val message=JSONObject().put("type",type).put("nonce",nonce)
                if(raw!=null)message.put("snapshot",checked(raw))
                val reply=checkNotNull(GeckoHost.background.request(message,8000))
                check(reply.optString("type")=="sessionResult"&&reply.optString("nonce")==nonce&&reply.optBoolean("ok"))
                reply
            }catch(e:kotlinx.coroutines.CancellationException){throw e}catch(_:Exception){error("SESSION_SYNC_FAILED")}
        }
        internal suspend fun read(context:Context)=checked(command(context,"sessionRead").getString("snapshot"))
        internal suspend fun write(context:Context,raw:String){command(context,"sessionWrite",raw)}
        suspend fun hostRead(context:Context):Bundle=hostLock.withLock {
            check(!WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
            val raw=read(context)
            Bundle().apply{putBoolean("ok",true);putString("snapshot",raw);putString("revision",revision(raw))}
        }
        suspend fun hostWrite(context:Context,args:Bundle):Bundle=hostLock.withLock {
            check(!WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
            val result=Bundle().apply{putBoolean("ok",false)}
            // A login/logout or other UI-session change wins over an older scanner snapshot.
            if(WatcherAutomation.uiVisible)return@withLock result
            val before=read(context)
            if(revision(before)!=args.getString("revision")||WatcherAutomation.uiVisible)return@withLock result
            val incoming=checked(checkNotNull(args.getString("snapshot")))
            if(identity(before)==null||identity(incoming)!=identity(before)||(!value(before,"xs").isNullOrBlank()&&value(incoming,"xs").isNullOrBlank()))return@withLock result
            command(context,"sessionMerge",incoming)
            val after=read(context)
            result.apply{putBoolean("ok",true);putString("revision",revision(after))}
        }
    }
}
