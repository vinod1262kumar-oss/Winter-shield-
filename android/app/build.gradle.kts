
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("kotlin-kapt")
}

fun String.asBuildConfigString(): String {
    val escaped = replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\n", "\\n")
        .replace("\r", "\\r")
    return "\"$escaped\""
}

val winterShieldSupabaseUrl = providers.gradleProperty("WINTERSHIELD_SUPABASE_URL")
    .orElse(providers.environmentVariable("WINTERSHIELD_SUPABASE_URL"))
    .getOrElse("")
val winterShieldSupabaseAnonKey = providers.gradleProperty("WINTERSHIELD_SUPABASE_ANON_KEY")
    .orElse(providers.environmentVariable("WINTERSHIELD_SUPABASE_ANON_KEY"))
    .getOrElse("")

android {
    namespace = "com.wintershield.app"
    compileSdk = 34

    buildFeatures {
        compose = true
        buildConfig = true
    }

    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.8"
    }

    defaultConfig {
        applicationId = "com.wintershield.app"
        minSdk = 23
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        buildConfigField(
            "String",
            "SUPABASE_URL",
            winterShieldSupabaseUrl.asBuildConfigString()
        )
        buildConfigField(
            "String",
            "SUPABASE_ANON_KEY",
            winterShieldSupabaseAnonKey.asBuildConfigString()
        )
        buildConfigField(
            "String",
            "API_BASE_URL",
            "\"https://winter-shield.ai.studio\""
        )
        buildConfigField(
            "String",
            "OAUTH_REDIRECT_URI",
            "\"com.wintershield.app://login-callback\""
        )
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation(platform("androidx.compose:compose-bom:2024.02.02"))
    implementation("androidx.activity:activity-compose:1.8.2")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    kapt("androidx.room:room-compiler:2.6.1")
    implementation("androidx.work:work-runtime-ktx:2.9.0")
    testImplementation("junit:junit:4.13.2")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
