package pl.jakubokruszek.flipwatcher.geckopoc

class WatcherTestRunner:androidx.test.runner.AndroidJUnitRunner(){
    override fun onCreate(arguments:android.os.Bundle){
        // Reflection also permits the upgrade test to install its older seed APK.
        runCatching{Class.forName("pl.jakubokruszek.flipwatcher.geckopoc.GeckoHost")
            .getDeclaredField("fixtureRuntimeAllowed").apply{isAccessible=true}.setBoolean(null,true)}
        runCatching{Class.forName("pl.jakubokruszek.flipwatcher.geckopoc.WatcherUpload")
            .getDeclaredField("nativeFixtureMode").apply{isAccessible=true}.setBoolean(null,true)}
        super.onCreate(arguments)
    }
}
