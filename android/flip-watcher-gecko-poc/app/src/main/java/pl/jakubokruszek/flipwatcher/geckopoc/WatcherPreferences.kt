package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.content.SharedPreferences
import android.os.Bundle
import java.util.concurrent.ConcurrentHashMap

/** Main-process ownership avoids the unsupported multi-process SharedPreferences cache mode. */
internal object WatcherPreferences {
    val allowed=setOf("watcher-automation-v1","watcher-scan-status-v1","watcher-source-summary-v1","watcher-memory-observations-v1","gecko_poc","watcher-render-comparison-v1","share_link_terminal_result_v1")
    private val groupStores=setOf("review_data_counts_v1","ocr_counts_v1","desktop_trial_summary_v1","photo_collection_v1","photo_diagnosis_v1")
    fun isAllowed(name:String)=name in allowed||groupStores.any{base->name==base||name.startsWith(base+"_")&&name.removePrefix(base+"_").matches(Regex("[A-Za-z0-9_.-]{1,100}"))}
    private val remote=ConcurrentHashMap<String,RemotePreferences>()
    fun get(context:Context,name:String):SharedPreferences {
        require(isAllowed(name))
        return if(!WatcherProcess.scanner)context.getSharedPreferences(name,Context.MODE_PRIVATE)
        else remote.getOrPut(name){RemotePreferences(context.applicationContext,name)}
    }
    private class RemotePreferences(val context:Context,val name:String):SharedPreferences {
        private val expectedState=ThreadLocal<String?>()
        private fun read(key:String?=null):Bundle=WatcherProcess.call(context,"preferences",Bundle().apply{putString("name",name);if(key!=null)putString("key",key)}).also {
            if(name=="watcher-scan-status-v1")expectedState.set(it.getString("state"))
        }
        override fun getAll():MutableMap<String,*> = read().let{b->b.keySet().associateWith{val value=b.get(it);if(value is ArrayList<*>)value.toSet()else value}.toMutableMap()}
        override fun getString(key:String?,def:String?)=read(key).getString(key,def)
        override fun getStringSet(key:String?,def:MutableSet<String>?)=read(key).getStringArrayList(key)?.toMutableSet()?:def
        override fun getInt(key:String?,def:Int)=read(key).getInt(key,def)
        override fun getLong(key:String?,def:Long)=read(key).getLong(key,def)
        override fun getFloat(key:String?,def:Float)=read(key).getFloat(key,def)
        override fun getBoolean(key:String?,def:Boolean)=read(key).getBoolean(key,def)
        override fun contains(key:String?)=read(key).containsKey(key)
        override fun registerOnSharedPreferenceChangeListener(listener:SharedPreferences.OnSharedPreferenceChangeListener?)=Unit
        override fun unregisterOnSharedPreferenceChangeListener(listener:SharedPreferences.OnSharedPreferenceChangeListener?)=Unit
        override fun edit():SharedPreferences.Editor=Editor()
        private inner class Editor:SharedPreferences.Editor {
            private val values=Bundle();private val removed=linkedSetOf<String>();private var clear=false
            override fun putString(key:String?,value:String?)=apply{if(value==null)remove(key)else{removed.remove(key);values.putString(checkNotNull(key),value)}}
            override fun putStringSet(key:String?,value:MutableSet<String>?)=apply{if(value==null)remove(key)else{removed.remove(key);values.putStringArrayList(checkNotNull(key),ArrayList(value))}}
            override fun putInt(key:String?,value:Int)=apply{removed.remove(key);values.putInt(checkNotNull(key),value)}
            override fun putLong(key:String?,value:Long)=apply{removed.remove(key);values.putLong(checkNotNull(key),value)}
            override fun putFloat(key:String?,value:Float)=apply{removed.remove(key);values.putFloat(checkNotNull(key),value)}
            override fun putBoolean(key:String?,value:Boolean)=apply{removed.remove(key);values.putBoolean(checkNotNull(key),value)}
            override fun remove(key:String?)=apply{val k=checkNotNull(key);values.remove(k);removed.add(k)}
            override fun clear()=apply{clear=true}
            override fun commit():Boolean=WatcherProcess.call(context,"edit",Bundle().apply{
                putString("name",name);putBundle("values",values);putStringArrayList("removed",ArrayList(removed));putBoolean("clear",clear)
                if(name=="watcher-scan-status-v1"){putBoolean("cas",true);putString("expected",expectedState.get())}
            }).getBoolean("ok")
            override fun apply(){check(commit()){"WATCHER_CONTROL_WRITE_FAILED"}}
        }
    }
}
