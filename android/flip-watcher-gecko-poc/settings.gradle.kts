pluginManagement {
    repositories {
        google()
        // Official Google mirror of the same fixed Maven Central artifacts.
        // Central rate-limits clean GitHub runners (HTTP 429); no version changes.
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        // Official Google mirror of the same fixed Maven Central artifacts.
        // Central rate-limits clean GitHub runners (HTTP 429); no version changes.
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
        // GeckoView is published only to Mozilla's Maven repository.
        exclusiveContent {
            forRepository { maven("https://maven.mozilla.org/maven2/") }
            filter { includeGroup("org.mozilla.geckoview") }
        }
    }
}

rootProject.name = "Flip Watcher Gecko POC"
include(":app")
