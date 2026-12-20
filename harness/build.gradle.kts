plugins {
    kotlin("jvm") version "2.0.21"
}

repositories {
    mavenCentral()
}

dependencyLocking {
    lockAllConfigurations()
}

dependencies {
    implementation("com.fasterxml.jackson.core:jackson-annotations:2.18.3")
    implementation("com.fasterxml.jackson.core:jackson-databind:2.18.3")
    implementation("com.fasterxml.jackson.module:jackson-module-kotlin:2.18.3")
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher:1.11.4")
}

// Copy ONLY the generated Kotlin model files (no generated Gradle scripts or code executed).
val generatedRoot = layout.projectDirectory.dir("../generated")
sourceSets {
    main {
        kotlin.srcDir(generatedRoot.dir("level-a-7.18.0/src/main/kotlin/org/devctx/v3/levela/v7_18_0/models"))
        kotlin.srcDir(generatedRoot.dir("level-a-7.19.0/src/main/kotlin/org/devctx/v3/levela/v7_19_0/models"))
        kotlin.srcDir(generatedRoot.dir("level-a-7.23.0/src/main/kotlin/org/devctx/v3/levela/v7_23_0/models"))
        kotlin.srcDir(generatedRoot.dir("level-b-7.18.0/src/main/kotlin/org/devctx/v3/levelb/v7_18_0/models"))
        kotlin.srcDir(generatedRoot.dir("level-b-7.19.0/src/main/kotlin/org/devctx/v3/levelb/v7_19_0/models"))
        kotlin.srcDir(generatedRoot.dir("level-b-7.23.0/src/main/kotlin/org/devctx/v3/levelb/v7_23_0/models"))
    }
}

kotlin {
    jvmToolchain(17)
}

tasks.test {
    useJUnitPlatform()
    systemProperty("devctx.root", layout.projectDirectory.dir("..").asFile.absolutePath)
    systemProperty(
        "devctx.out",
        project.findProperty("devctxOut")?.toString()
            ?: layout.projectDirectory.dir("../evidence/raw-observations-latest.json").asFile.absolutePath,
    )
    testLogging {
        events("passed", "skipped", "failed")
        showStandardStreams = true
    }
}
