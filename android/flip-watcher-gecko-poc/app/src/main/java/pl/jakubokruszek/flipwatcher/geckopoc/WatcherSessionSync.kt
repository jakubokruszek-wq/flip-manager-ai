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

/** Session snapshots stay in same-UID Binder/memory, an encrypted no-backup vault and private Gecko profiles.
 * They are never put in WorkManager Data, SharedPreferences, outbox, diagnostics or HTTP. */
internal class WatcherSessionSync(private val context:Context) {
    private var base:String?=null
    fun invalidate(){base=null}
    suspend fun start() {
        check(WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
        val snapshot=WatcherProcess.call(context,"sessionRead")
        check(snapshot.getBoolean("ok")){"SESSION_SYNC_FAILED"}
        val raw=checked(checkNotNull(snapshot.getString("snapshot")))
        check(identity(raw)!=null&&!value(raw,"xs").isNullOrBlank()){"LOGIN_REQUIRED"}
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
        internal var mainLiveCommands=0
            private set
        private fun checked(raw:String):String = try{require(raw.length<=65536);require(JSONArray(raw).length()<=128);raw}catch(_:Exception){error("SESSION_SYNC_FAILED")}
        private fun value(raw:String,name:String):String? {
            val a=JSONArray(raw)
            return (0 until a.length()).map{a.getJSONObject(it)}.firstOrNull{it.optString("name")==name&&it.optString("domain").removePrefix(".")=="facebook.com"&&it.optString("path")=="/"&&(it.optBoolean("session")||it.optDouble("expirationDate",0.0)>System.currentTimeMillis()/1000.0)}?.optString("value")
        }
        private fun identity(raw:String)=value(raw,"c_user")?.takeIf{it.matches(Regex("[0-9]{1,30}"))}
        private fun revision(raw:String)=MessageDigest.getInstance("SHA-256").digest(raw.toByteArray()).joinToString(""){"%02x".format(it)}
        private suspend fun command(context:Context,type:String,raw:String?=null):JSONObject=withContext(Dispatchers.Main){
            val stage=if(WatcherProcess.scanner)"SESSION_SCANNER" else "SESSION_MAIN"
            try {
                if(!WatcherProcess.scanner)mainLiveCommands++
                GeckoHost.collectorExtension(context)
                check(GeckoHost.background.awaitPort(8000)){"${stage}_PORT_UNAVAILABLE"}
                val nonce=UUID.randomUUID().toString()
                val message=JSONObject().put("type",type).put("nonce",nonce)
                if(raw!=null)message.put("snapshot",checked(raw))
                val reply=checkNotNull(GeckoHost.background.request(message,8000)){"${stage}_REPLY_TIMEOUT"}
                check(reply.optString("type")=="sessionResult"&&reply.optString("nonce")==nonce){"${stage}_APPLY_FAILED"}
                if(!reply.optBoolean("ok")){
                    val code=reply.optString("reason").takeIf{it in setOf("COOKIE_READ_FAILED","COOKIE_SNAPSHOT_INVALID","COOKIE_REMOVE_FAILED","COOKIE_WRITE_REJECTED","COOKIE_WRITE_EMPTY")}
                    error(if(code==null)"${stage}_APPLY_FAILED" else "${stage}_$code")
                }
                reply
            }catch(e:kotlinx.coroutines.CancellationException){throw e}catch(e:Exception){
                val safe=e.message?.takeIf{it in setOf("${stage}_PORT_UNAVAILABLE","${stage}_REPLY_TIMEOUT","${stage}_APPLY_FAILED","${stage}_COOKIE_READ_FAILED","${stage}_COOKIE_SNAPSHOT_INVALID","${stage}_COOKIE_REMOVE_FAILED","${stage}_COOKIE_WRITE_REJECTED","${stage}_COOKIE_WRITE_EMPTY")}
                error(safe?:"${stage}_EXTENSION_FAILED")
            }
        }
        internal suspend fun read(context:Context)=checked(command(context,"sessionRead").getString("snapshot"))
        internal suspend fun write(context:Context,raw:String){command(context,"sessionWrite",raw)}
        /** Runs only while the UI engine is awake. Never restores over a newer UI login/logout. */
        suspend fun prepareForeground(context:Context)=hostLock.withLock {
            check(!WatcherProcess.scanner&&WatcherAutomation.uiVisible){"SESSION_FOREGROUND_REQUIRED"}
            val before=read(context)
            val saved=withContext(Dispatchers.IO){WatcherSessionVault.load(context)}
            val refreshed=if(saved!=null&&saved.mainRevision==revision(before)&&identity(before)!=null&&identity(saved.raw)==identity(before)&&revision(saved.raw)!=revision(before)) {
                command(context,"sessionMerge",checked(saved.raw));read(context)
            }else before
            val currentRevision=revision(refreshed)
            if(saved==null||saved.raw!=refreshed||saved.mainRevision!=currentRevision)
                withContext(Dispatchers.IO){WatcherSessionVault.save(context,WatcherSessionVault.Snapshot(refreshed,currentRevision))}
        }
        suspend fun hostRead(context:Context):Bundle=hostLock.withLock {
            check(!WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
            // No call to the UI Gecko runtime: Android may have suspended it overnight.
            val saved=withContext(Dispatchers.IO){WatcherSessionVault.load(context)}?:error("SESSION_PREPARE_REQUIRED")
            val raw=checked(saved.raw)
            Bundle().apply{putBoolean("ok",true);putString("snapshot",raw);putString("revision",revision(raw))}
        }
        suspend fun hostWrite(context:Context,args:Bundle):Bundle=hostLock.withLock {
            check(!WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
            val result=Bundle().apply{putBoolean("ok",false)}
            // A login/logout or other UI-session change wins over an older scanner snapshot.
            if(WatcherAutomation.uiVisible)return@withLock result
            val saved=withContext(Dispatchers.IO){WatcherSessionVault.load(context)}?:return@withLock result
            val before=checked(saved.raw)
            if(revision(before)!=args.getString("revision")||WatcherAutomation.uiVisible)return@withLock result
            val incoming=checked(checkNotNull(args.getString("snapshot")))
            if(identity(before)==null||identity(incoming)!=identity(before)||(!value(before,"xs").isNullOrBlank()&&value(incoming,"xs").isNullOrBlank()))return@withLock result
            withContext(Dispatchers.IO){WatcherSessionVault.save(context,WatcherSessionVault.Snapshot(incoming,saved.mainRevision))}
            result.apply{putBoolean("ok",true);putString("revision",revision(incoming))}
        }
    }
}
