package org.devctx.v3.harness

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.devctx.v3.levela.v7_18_0.models.ChannelType as A718
import org.devctx.v3.levela.v7_19_0.models.ChannelType as A719
import org.devctx.v3.levela.v7_23_0.models.ChannelType as A723
import org.devctx.v3.levelb.v7_18_0.models.ChannelResponse as Resp718
import org.devctx.v3.levelb.v7_18_0.models.ChannelType as B718
import org.devctx.v3.levelb.v7_19_0.models.ChannelResponse as Resp719
import org.devctx.v3.levelb.v7_19_0.models.ChannelType as B719
import org.devctx.v3.levelb.v7_23_0.models.ChannelResponse as Resp723
import org.devctx.v3.levelb.v7_23_0.models.ChannelType as B723
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.File
import java.time.Instant

data class RawObservation(
    val level: String,
    val generatorVersion: String,
    val entryPoint: String,
    val inputId: String,
    val inputCategory: String,
    val syntheticControl: Boolean,
    val returnedValue: String?,
    val returnedNull: Boolean,
    val threw: Boolean,
    val exceptionType: String?,
    val rootCauseType: String?,
    val sanitizedMessage: String?,
)

class OpenApiEnumExperimentTest {

    private val mapper: ObjectMapper = jacksonObjectMapper()

    private fun rootCause(t: Throwable): Throwable {
        var cur: Throwable = t
        val seen = mutableSetOf<Throwable>()
        while (cur.cause != null && seen.add(cur)) {
            cur = cur.cause!!
        }
        return cur
    }

    private fun sanitize(msg: String?): String? =
        msg?.replace(Regex("[\\r\\n\\t]+"), " ")?.take(180)

    private fun captureCall(
        level: String,
        version: String,
        entryPoint: String,
        inputId: String,
        inputCategory: String,
        syntheticControl: Boolean = false,
        fn: () -> Any?,
    ): RawObservation {
        return try {
            val result = fn()
            RawObservation(
                level = level,
                generatorVersion = version,
                entryPoint = entryPoint,
                inputId = inputId,
                inputCategory = inputCategory,
                syntheticControl = syntheticControl,
                returnedValue = result?.toString(),
                returnedNull = result == null,
                threw = false,
                exceptionType = null,
                rootCauseType = null,
                sanitizedMessage = null,
            )
        } catch (t: Throwable) {
            val rc = rootCause(t)
            RawObservation(
                level = level,
                generatorVersion = version,
                entryPoint = entryPoint,
                inputId = inputId,
                inputCategory = inputCategory,
                syntheticControl = syntheticControl,
                returnedValue = null,
                returnedNull = false,
                threw = true,
                exceptionType = t.javaClass.name,
                rootCauseType = rc.javaClass.name,
                sanitizedMessage = sanitize(t.message),
            )
        }
    }

    private fun runSyntheticPolicyMapper(policy: String, decoded: String?, threw: Boolean): Pair<String?, Boolean> {
        if (policy == "strict-decoder") {
            if (threw || decoded == null) return Pair(null, true)
            return Pair(decoded, false)
        }
        if (policy == "correct-fallback") {
            if (threw || decoded == null) return Pair("UNSUPPORTED", false)
            return Pair(decoded, false)
        }
        // Intentionally wrong synthetic mapper control (NEVER attributed to real SDKs!)
        if (threw || decoded == null) return Pair("WEB", false)
        return Pair(decoded, false)
    }

    @Test
    fun executeLevelAAndLevelBExperiment() {
        val started = System.nanoTime()
        val rootDir = File(System.getProperty("devctx.root"))
        val outFile = File(System.getProperty("devctx.out"))
        val observations = mutableListOf<RawObservation>()

        // --- LEVEL A: Upstream enum behavior ---
        val levelAInputs = listOf<Pair<String, Any?>>(
            "ANDROID" to "ANDROID",
            "IOS" to "IOS",
            "WEB" to "WEB",
            "UNKNOWN" to "UNKNOWN",
            "null" to null,
        )

        for ((id, raw) in levelAInputs) {
            val jsonLiteral = if (raw == null) "null" else "\"$raw\""
            val cat = if (id == "UNKNOWN" || id == "null") "probe" else "control"

            // 7.18.0
            observations += captureCall("A", "7.18.0", "direct-decode", id, cat) { A718.decode(raw) }
            observations += captureCall("A", "7.18.0", "jackson-enum", id, cat) {
                mapper.readValue(jsonLiteral, A718::class.java)
            }

            // 7.19.0
            observations += captureCall("A", "7.19.0", "direct-decode", id, cat) { A719.decode(raw) }
            observations += captureCall("A", "7.19.0", "jackson-enum", id, cat) {
                mapper.readValue(jsonLiteral, A719::class.java)
            }

            // 7.23.0 (positive control for PR #23823)
            observations += captureCall("A", "7.23.0", "direct-decode", id, cat) { A723.decode(raw) }
            observations += captureCall("A", "7.23.0", "direct-decodeOrNull", id, cat) { A723.decodeOrNull(raw) }
            observations += captureCall("A", "7.23.0", "jackson-enum", id, cat) {
                mapper.readValue(jsonLiteral, A723::class.java)
            }
        }

        // --- LEVEL B: Frozen baseline GET /channel clients ---
        val payloadsDir = File(rootDir, "experiment/payloads")
        val payloadSpecs = listOf(
            Triple("android", "android.json", "baseline-control"),
            Triple("ios", "ios.json", "control"),
            Triple("tablet", "tablet.json", "candidate-enum-added"),
            Triple("invalid-null", "invalid-null.json", "invalid-control"),
            Triple("invalid-absent", "invalid-absent.json", "invalid-control"),
        )

        for ((inputId, fileName, category) in payloadSpecs) {
            val payload = File(payloadsDir, fileName).readText(Charsets.UTF_8).trim()
            val node: JsonNode = mapper.readTree(payload)
            val hasField = node.has("channel")
            val rawField: Any? = if (!hasField || node.get("channel").isNull) null else node.get("channel").asText()

            // 7.18.0 frozen baseline client
            val r718 = captureCall("B", "7.18.0", "jackson-response-model", inputId, category) {
                mapper.readValue(payload, Resp718::class.java).channel
            }
            observations += r718
            val d718 = captureCall("B", "7.18.0", "direct-decode", inputId, category) {
                if (!hasField) throw NoSuchElementException("Field 'channel' absent")
                B718.decode(rawField)
            }
            observations += d718

            // 7.19.0 frozen baseline client
            val r719 = captureCall("B", "7.19.0", "jackson-response-model", inputId, category) {
                mapper.readValue(payload, Resp719::class.java).channel
            }
            observations += r719
            val d719 = captureCall("B", "7.19.0", "direct-decode", inputId, category) {
                if (!hasField) throw NoSuchElementException("Field 'channel' absent")
                B719.decode(rawField)
            }
            observations += d719

            // 7.23.0 frozen baseline client
            val r723 = captureCall("B", "7.23.0", "jackson-response-model", inputId, category) {
                mapper.readValue(payload, Resp723::class.java).channel
            }
            observations += r723
            val d723 = captureCall("B", "7.23.0", "direct-decode", inputId, category) {
                if (!hasField) throw NoSuchElementException("Field 'channel' absent")
                B723.decode(rawField)
            }
            observations += d723
            observations += captureCall("B", "7.23.0", "direct-decodeOrNull", inputId, category) {
                if (!hasField) throw NoSuchElementException("Field 'channel' absent")
                B723.decodeOrNull(rawField)
            }

            // Clearly labelled SYNTHETIC policy mapper controls (never attributed to real SDKs!)
            for (policy in listOf("wrong-mapper", "correct-fallback", "strict-decoder")) {
                val (mapped, mappedThrew) = runSyntheticPolicyMapper(policy, d718.returnedValue, d718.threw)
                observations += RawObservation(
                    level = "B",
                    generatorVersion = "7.18.0",
                    entryPoint = "synthetic-policy:$policy",
                    inputId = inputId,
                    inputCategory = category,
                    syntheticControl = true,
                    returnedValue = mapped,
                    returnedNull = mapped == null && !mappedThrew,
                    threw = mappedThrew,
                    exceptionType = if (mappedThrew) "IllegalArgumentException" else null,
                    rootCauseType = if (mappedThrew) "IllegalArgumentException" else null,
                    sanitizedMessage = if (mappedThrew) "Strict decoder rejected value" else null,
                )
            }
        }

        val elapsedMs = (System.nanoTime() - started) / 1_000_000.0

        val envelope = mapOf(
            "schemaVersion" to 1,
            "capturedAt" to Instant.now().toString(),
            "elapsedMs" to elapsedMs,
            "runtime" to mapOf(
                "javaVersion" to System.getProperty("java.version"),
                "javaVendor" to System.getProperty("java.vendor"),
                "osName" to System.getProperty("os.name"),
                "osArch" to System.getProperty("os.arch"),
                "kotlinStdlib" to "2.0.21",
                "jacksonVersion" to "2.18.3",
                "junitVersion" to "5.11.4",
            ),
            "observations" to observations,
        )

        outFile.parentFile.mkdirs()
        mapper.writerWithDefaultPrettyPrinter().writeValue(outFile, envelope)

        // Minimal sanity check: valid baseline ANDROID parses identically on all three real versions.
        assertEquals(A718.ANDROID, A718.decode("ANDROID"))
        assertEquals(A719.ANDROID, A719.decode("ANDROID"))
        assertEquals(A723.ANDROID, A723.decode("ANDROID"))
        assertTrue(observations.size >= 50)
    }
}
