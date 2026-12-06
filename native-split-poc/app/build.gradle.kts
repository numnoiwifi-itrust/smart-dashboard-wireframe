plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.dashx.splitlab"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.dashx.splitlab"
        minSdk = 26
        targetSdk = 34
        versionCode = 383
        versionName = "0.1-rev383"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
