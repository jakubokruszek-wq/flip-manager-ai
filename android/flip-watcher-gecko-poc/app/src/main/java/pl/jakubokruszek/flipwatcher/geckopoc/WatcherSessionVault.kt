package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Main-process-owned, authenticated encryption; excluded from backups. No network or logging.
 * Call only under WatcherSessionSync's hostLock. Never regenerate a lost key for existing bytes. */
internal object WatcherSessionVault {
    data class Snapshot(val raw:String,val mainRevision:String)
    private const val KEY="watcher-private-session-v1"
    private val aad="watcher/session-vault/v1".toByteArray()
    private fun file(c:Context)=AtomicFile(File(c.noBackupFilesDir,"watcher-session-v1.bin"))
    private fun key(create:Boolean):SecretKey {
        val store=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (store.getKey(KEY,null) as? SecretKey)?.let{return it}
        check(create){"SESSION_CACHE_KEY_MISSING"}
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply{
            init(KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    fun load(c:Context):Snapshot? {
        check(!WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
        val target=file(c)
        if(!target.baseFile.exists()&&!File(target.baseFile.path+".bak").exists())return null
        try {
            val bytes=target.openRead().use{input->
                val out=java.io.ByteArrayOutputStream();val buffer=ByteArray(4096)
                while(true){val n=input.read(buffer);if(n<0)break;require(out.size()+n<=400_000);out.write(buffer,0,n)}
                out.toByteArray()
            }
            require(bytes.size in 29..400_000)
            val cipher=Cipher.getInstance("AES/GCM/NoPadding").apply{init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,bytes.copyOfRange(0,12)));updateAAD(aad)}
            val j=JSONObject(String(cipher.doFinal(bytes.copyOfRange(12,bytes.size)),Charsets.UTF_8))
            require(j.getInt("version")==1)
            val raw=j.getString("snapshot");val revision=j.getString("mainRevision")
            require(raw.length<=65536&&revision.matches(Regex("[a-f0-9]{64}")))
            return Snapshot(raw,revision)
        }catch(_:Exception){error("SESSION_CACHE_READ_FAILED")}
    }
    fun save(c:Context,value:Snapshot) {
        check(!WatcherProcess.scanner){"SESSION_PROCESS_INVALID"}
        require(value.raw.length<=65536&&value.mainRevision.matches(Regex("[a-f0-9]{64}")))
        try {
            val raw=JSONObject().put("version",1).put("snapshot",value.raw).put("mainRevision",value.mainRevision).toString()
            val cipher=Cipher.getInstance("AES/GCM/NoPadding").apply{init(Cipher.ENCRYPT_MODE,key(true));updateAAD(aad)}
            val target=file(c);val out=target.startWrite()
            try{out.write(cipher.iv);out.write(cipher.doFinal(raw.toByteArray()));target.finishWrite(out)}catch(e:Exception){target.failWrite(out);throw e}
        }catch(_:Exception){error("SESSION_CACHE_WRITE_FAILED")}
    }
}
