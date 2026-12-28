package pl.jakubokruszek.flipwatcher.geckopoc

import android.app.Application
import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.work.Data
import androidx.work.OneTimeWorkRequest
import androidx.work.multiprocess.RemoteListenableWorker

/** The engine alone owns the original Gecko profile; the dashboard never opens it. */
internal object WatcherProcess {
    const val SUFFIX=":watcher_engine"
    private val name by lazy { if(android.os.Build.VERSION.SDK_INT>=28)Application.getProcessName()else java.io.File("/proc/self/cmdline").inputStream().use{stream->ByteArray(256).let{buffer->val count=stream.read(buffer);String(buffer,0,count.coerceAtLeast(0)).substringBefore('\u0000')}} }
    private lateinit var app:Context
    fun install(context:Context){app=context.applicationContext}
    internal fun initializeScannerOcr(){
        check(scanner)
        com.google.mlkit.common.MlKit.initialize(app)
    }
    fun main(context:Context)=name==context.applicationInfo.processName
    val scanner:Boolean get()=name.endsWith(SUFFIX)
    fun uri(context:Context):Uri=Uri.parse("content://${context.packageName}.watcher-control")
    fun call(context:Context,method:String,args:Bundle=Bundle()):Bundle =
        checkNotNull(context.contentResolver.call(uri(context),method,null,args)){"WATCHER_CONTROL_UNAVAILABLE"}
    fun workData(context:Context)=Data.Builder()
        .putString(RemoteListenableWorker.ARGUMENT_PACKAGE_NAME,context.packageName)
        .putString(RemoteListenableWorker.ARGUMENT_CLASS_NAME,"androidx.work.multiprocess.RemoteWorkerService").build()
    fun request(context:Context)=OneTimeWorkRequest.Builder(RemoteWatcherWorker::class.java).setInputData(workData(context))
    fun dispatch(context:Context,action:String):Boolean {
        if(!scanner)return false
        check(call(context,"work",Bundle().apply{putString("action",action)}).getBoolean("ok")){"WATCHER_CONTROL_FAILED"}
        return true
    }
    fun cancel(context:Context,action:String,name:String){
        if(scanner)check(call(context,"work",Bundle().apply{putString("action",action);putString("name",name)}).getBoolean("ok"))
        else if(action=="cancelUnique")androidx.work.WorkManager.getInstance(context).cancelUniqueWork(name)
        else androidx.work.WorkManager.getInstance(context).cancelAllWorkByTag(name)
    }
    fun visible(context:Context=app)=call(context,"window").getBoolean("visible",true)
    fun ready(context:Context)=call(context,"window").getBoolean("ready",false)
}
