package pl.jakubokruszek.flipwatcher.geckopoc

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension
import java.util.UUID

/**
 * Native-messaging link between the app and the content script of ONE
 * GeckoSession. The content script opens a port on every page load; the app
 * keeps only the latest trusted one. A page change closes the port, which
 * fails any running scan with PORT_CLOSED — so a scan never continues on
 * another page. All calls on the main thread.
 */
class CollectorChannel(
    private val session: GeckoSession,
    private val fixtureMode: Boolean = false,
    private val onVisibleStop: () -> Unit = {},
    private val onPageDisconnect: () -> Unit = onVisibleStop,
    private val onPageConnected: () -> Unit = {},
    private val onShareStop: () -> Unit = {},
    private val onDesktopStop: () -> Unit = {},
    private val onDesktopGesture: (String) -> Unit = {},
    private val onProbe: (PageProbe) -> Unit = {},
) {
    private var closed=false
    private var boundExtension:WebExtension?=null
    private var shareNonce: String? = null
    private var desktopNonce: String? = null
    internal var viewportBridge:DesktopViewportBridge?=null
    internal var lastViewportCaptureCounts:List<Int> = emptyList();private set
    private var fixtureDesktopRequest:(()->Unit)?=null
    internal fun onFixtureDesktopRequest(callback:()->Unit){check(fixtureMode){"FIXTURE_ONLY"};fixtureDesktopRequest=callback}
    internal fun disconnectFixturePort():Boolean {
        check(fixtureMode){"FIXTURE_ONLY"}
        val current=port?:return false
        current.disconnect()
        // Local disconnect need not notify its own delegate. Complete the same
        // native disconnect path explicitly in this fixture-only fault injection;
        // a later Gecko callback sees a retired port and is safely ignored.
        if(port===current)portDelegate.onDisconnect(current)
        return true
    }
    private var port: WebExtension.Port? = null
    private var portReady: CompletableDeferred<Unit> = CompletableDeferred()
    private val pending = HashMap<String, CompletableDeferred<JSONObject?>>()

    /** Messages refused because of their origin; shown in diagnostics. */
    var untrustedPorts = 0
        private set

    var connectedUrl: String? = null; private set
    val isConnected: Boolean get() = port != null
    /** Monotonic within this channel: rejects a port from before a native reload. RAM only. */
    var connectionGeneration = 0L; private set

    private val portDelegate = object : WebExtension.PortDelegate {
        override fun onPortMessage(message: Any, port: WebExtension.Port) {
            if (port !== this@CollectorChannel.port) return
            val json = ScanProtocol.asJson(message) ?: return
            when (json.optString("type")) {
                "desktopViewportRequest" -> viewportBridge?.handle(json){ack->if(port===this@CollectorChannel.port)runCatching{port.postMessage(ack)}}
                "desktopGestureHint" -> desktopNonce?.let{nonce->DesktopProtocol.gestureHint(json,nonce)?.let(onDesktopGesture)}
                "desktopPreviewStop" -> if(json.optString("nonce")==desktopNonce)onDesktopStop()
                "shareLinkStop" -> if (json.optString("nonce") == shareNonce) onShareStop()
                "visiblePostsStop" -> onVisibleStop()
                "ready" -> ScanProtocol.parseProbe(json.optJSONObject("probe"))?.let(onProbe)
                "frameTimingResult", "joinedGroupsResult", "profilePreviewResult", "reviewImagesResult", "reviewPostResult", "desktopDocumentProof", "desktopArmed", "desktopPreviewResult", "shareLinkContextResult", "mainTransportResult", "responseLoadArmed", "responseDiagnosisResult", "visiblePostsResult", "probeResult", "scanResult", "groupProbeResult", "domDiagnosisResult", "structureDiagnosisResult", "networkControlResult", "loadDomStatsResult" -> {
                    ScanProtocol.parseProbe(json.optJSONObject("probe"))?.let(onProbe)
                    pending.remove(json.optString("nonce"))?.let { reply ->
                        android.os.Handler(android.os.Looper.getMainLooper()).post { reply.complete(if (port === this@CollectorChannel.port) json else null) }
                    }
                }
            }
        }

        override fun onDisconnect(port: WebExtension.Port) {
            if (port !== this@CollectorChannel.port) return
            this@CollectorChannel.port = null
            connectedUrl = null
            portReady = CompletableDeferred()
            val interrupted = pending.values.toList()
            pending.clear()
            // Gecko tears down its native port AFTER this callback returns.
            // Main.immediate awaiters must not close the session reentrantly.
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                interrupted.forEach { it.complete(null) }
            }
            onPageDisconnect()
        }
    }

    private val messageDelegate = object : WebExtension.MessageDelegate {
        override fun onConnect(port: WebExtension.Port) {
            if(closed){runCatching{port.disconnect()};return}
            val sender = port.sender
            if (!PocPolicy.isTrustedSender(sender.url, sender.isTopLevel, fixtureMode)) {
                untrustedPorts++
                port.disconnect()
                return
            }
            if (this@CollectorChannel.port != null) {
                val interrupted = pending.values.toList()
                pending.clear()
                android.os.Handler(android.os.Looper.getMainLooper()).post {
                    interrupted.forEach { it.complete(null) }
                }
            }
            // Gecko owns the physical teardown of old document ports. Explicitly
            // disconnecting here can race a queued disconnectFromExtension event.
            this@CollectorChannel.port = port
            connectedUrl = sender.url
            connectionGeneration++
            port.setDelegate(portDelegate)
            portReady.complete(Unit)
            onPageConnected()
        }

        override fun onMessage(nativeApp: String, message: Any, sender: WebExtension.MessageSender): GeckoResult<Any>? = null
    }

    fun attach(extension: WebExtension) {
        check(!closed)
        session.webExtensionController.setMessageDelegate(extension, messageDelegate, PocPolicy.NATIVE_APP)
        boundExtension=extension
    }

    suspend fun awaitPort(timeoutMs: Long): Boolean = withTimeoutOrNull(timeoutMs) { portReady.await(); true } ?: false

    internal var documentProofDenied=false;private set
    suspend fun desktopDocumentProof(group:String=PocPolicy.APPROVED_GROUP_ID):DesktopDocumentProof? {
        val nonce=UUID.randomUUID().toString()
        val result=request(nonce,JSONObject().put("type","desktopDocumentProofRequest").put("nonce",nonce).put("consent",true).put("groupId",group).put("allowLoopback",fixtureMode),1500)
        documentProofDenied=DesktopProtocol.documentProofDenied(result,nonce)
        return DesktopProtocol.documentProof(result,nonce)
    }
    suspend fun armDesktop(nonce:String,consent:Boolean,group:String=PocPolicy.APPROVED_GROUP_ID,windowMs:Int=60_000):String {
        if(!consent)return "STOP"
        desktopNonce=nonce;lastViewportCaptureCounts=emptyList()
        val result=request(nonce,JSONObject().put("type","armDesktopPreview").put("nonce",nonce).put("consent",true).put("desktopConsent",true).put("groupId",group).put("allowLoopback",fixtureMode).put("windowMs",windowMs),5_000)
        return if(result?.optString("type")=="desktopArmed"&&result.optString("nonce")==nonce)result.optString("status").takeIf{it in setOf("ARMED","STOP","BUSY","UNSUPPORTED")}?:"STOP" else "STOP"
    }
    suspend fun desktopPreview(nonce:String,documentAfter:Long,remainingMs:Int,group:String=PocPolicy.APPROVED_GROUP_ID,previous:DesktopDocumentProof?=null,baseline:Boolean=false,gesture:Boolean=false,fastScroll:Boolean=false,expandMessages:Boolean=false,includePostText:Boolean=false,responseTimeoutMs:Int=remainingMs):DesktopReply? {
        if(desktopNonce!=nonce||previous==null)return null
        val result=request(nonce,JSONObject().put("type","desktopPreview").put("nonce",nonce).put("consent",true).put("groupId",group).put("allowLoopback",fixtureMode).put("documentAfter",documentAfter).put("remainingMs",remainingMs).put("previousDocumentId",previous.documentId).put("previousTimeOrigin",previous.timeOrigin).put("baselineScroll",baseline).put("gestureScroll",gesture).put("fastScroll",fastScroll).put("viewportConsent",!baseline&&viewportBridge!=null).put("photosConsent",!baseline&&viewportBridge?.capturesEnabled==true).put("messageConsent",expandMessages).put("includePostText",includePostText),responseTimeoutMs.toLong().coerceIn(500,if(includePostText)150_000 else 60_000))
        return DesktopProtocol.parse(result,nonce,group,includePostText)
    }
    fun abortDesktop(){viewportBridge?.let{it.close();lastViewportCaptureCounts=it.captureCounts.toList()};viewportBridge=null;desktopNonce=null;runCatching{port?.postMessage(JSONObject().put("type","abortDesktopPreview").put("nonce",UUID.randomUUID().toString()))}}

    internal var reviewFailureReason:String?=null;private set
    internal var reviewPageVisible:Int?=null;private set
    internal var reviewPageFocused:Int?=null;private set
    suspend fun reviewPost(row:DesktopRow,expectedUrl:String,consent:Boolean=false,group:String=PocPolicy.APPROVED_GROUP_ID,observe:(String)->Unit={}):ReviewPostReply? =
        readPost(row,expectedUrl,consent,group,false,observe)

    suspend fun recoverPost(row:DesktopRow,expectedUrl:String,group:String):ReviewPostReply? =
        readPost(row,expectedUrl,true,group,true,{})

    private suspend fun readPost(row:DesktopRow,expectedUrl:String,consent:Boolean,group:String,
                                 includeText:Boolean,observe:(String)->Unit):ReviewPostReply?{
        reviewFailureReason=null;reviewPageVisible=null;reviewPageFocused=null
        if(!consent||!ReviewDataGate.matches(expectedUrl,group,row.postId,fixtureMode)){reviewFailureReason="INPUT";return null}
        val nonce=UUID.randomUUID().toString()
        val reply=request(nonce,JSONObject().put("type","reviewPost").put("nonce",nonce).put("consent",true).put("reviewConsent",true).put("groupId",group).put("postId",row.postId).put("expectedUrl",expectedUrl).put("fixture",fixtureMode).put("previousRow",ReviewDataProtocol.row(row)).apply{if(includeText)put("includePostText",true)},5_000)
        observe(if(reply==null)"NO_REPLY" else if(reply.optString("status")=="OK")"REPLY_OK" else "REPLY_STOP")
        if(fixtureMode&&reply!=null){val stats=reply.optJSONObject("stats");observe("FOCUS_${stats?.optInt("pageFocused",-1)}_VISIBLE_${stats?.optInt("pageVisible",-1)}_EXACT_${stats?.optInt("verified",-1)}")}
        val parsed=ReviewDataProtocol.parse(reply,nonce,row.postId,group,includeText)
        if(parsed!=null){reviewPageVisible=reply?.optJSONObject("stats")?.optInt("pageVisible")?.takeIf{it in 0..1};reviewPageFocused=reply?.optJSONObject("stats")?.optInt("pageFocused")?.takeIf{it in 0..1}}
        reviewFailureReason=when{reply==null->"REPLY_TIMEOUT";parsed==null->"REPLY_INVALID";!parsed.safe&&parsed.reason=="ERROR"->"READER_ERROR";!parsed.safe->"CONTEXT";else->null};observe(if(parsed==null)"PARSE_STOP" else "PARSE_OK");return parsed
    }

    var reviewImageFixtureFailure:String?=null;private set
    var reviewImageOutcome:String="PROTOCOL";private set
    var reviewImageFilters:Map<String,Int> = emptyMap();private set
    var reviewImageDetails:Map<String,Int> = emptyMap();private set
    suspend fun reviewImages(row:DesktopRow,expectedUrl:String,view:org.mozilla.geckoview.GeckoView,images:DesktopThumbnails,consent:Boolean=false,group:String=PocPolicy.APPROVED_GROUP_ID,alive:()->Boolean):Boolean{
        return readReviewImages(row,expectedUrl,consent,group,alive){nonce,live->DesktopViewportBridge(view,nonce,images,live)}
    }
    /** Same own-post reader and commit checks, using this worker's off-screen surface. */
    internal suspend fun reviewBackgroundImages(row:DesktopRow,expectedUrl:String,view:WatcherViewport,images:DesktopThumbnails,group:String,alive:()->Boolean):Boolean =
        readReviewImages(row,expectedUrl,true,group,alive){nonce,live->DesktopViewportBridge(view,nonce,images,live,background=true)}

    private suspend fun readReviewImages(row:DesktopRow,expectedUrl:String,consent:Boolean,group:String,alive:()->Boolean,
                                        makeBridge:(String,()->Boolean)->DesktopViewportBridge):Boolean {
        reviewImageOutcome="PROTOCOL";reviewImageFilters=emptyMap();reviewImageDetails=emptyMap()
        if(!consent||!alive()||!ReviewDataGate.matches(expectedUrl,group,row.postId,fixtureMode))return false
        val nonce=UUID.randomUUID().toString();val generation=connectionGeneration
        fun live()=alive()&&isConnected&&connectionGeneration==generation&&connectedUrl==expectedUrl
        val bridge=makeBridge(nonce,::live);viewportBridge=bridge
        return try{
            val reply=request(nonce,JSONObject().put("type","reviewImages").put("nonce",nonce).put("consent",true).put("ocrConsent",true).put("groupId",group).put("postId",row.postId).put("expectedUrl",expectedUrl).put("fixture",fixtureMode),7_000)
            if(fixtureMode){val f=reply?.optJSONObject("fixtureFailure");reviewImageFixtureFailure=f?.let{"code=${it.optInt("code",0).coerceIn(0,4)},line=${it.optInt("line",0).coerceIn(0,1000)}"}}
            val outcome=ReviewImageChecks.reply(reply,nonce);reviewImageOutcome=outcome?:"PROTOCOL";reviewImageFilters=if(outcome!=null)ReviewImageChecks.filters(reply)?:emptyMap()else emptyMap();reviewImageDetails=if(outcome!=null)ReviewImageChecks.details(reply)?:emptyMap()else emptyMap()
            live()&&outcome!=null&&outcome!="CONTEXT"
        }finally{bridge.close();if(viewportBridge===bridge)viewportBridge=null}
    }

    suspend fun shareLinkProof(expectedUrl: String, consent: Boolean, newDocumentAfter: Long? = null): ShareContextReply {
        if (!consent) return ShareContextReply.ABSENT
        val nonce = UUID.randomUUID().toString(); shareNonce = nonce
        val reply = request(nonce, JSONObject().put("type", "shareLinkContext").put("nonce", nonce).put("consent", true)
            .apply { if (newDocumentAfter != null) put("newDocumentAfter", newDocumentAfter) }.put("expectedUrl", expectedUrl).put("groupId", if (fixtureMode) FIXTURE_GROUP_ID else PocPolicy.APPROVED_GROUP_ID).put("fixture", fixtureMode), 1_500)
        return ShareContextReply.parse(reply, nonce)
    }
    suspend fun shareLinkContext(expectedUrl: String, consent: Boolean, newDocumentAfter: Long? = null): Pair<Boolean, Boolean>? =
        when(shareLinkProof(expectedUrl, consent, newDocumentAfter)) {
            ShareContextReply.UNSAFE -> false to false
            ShareContextReply.LOADING -> true to false
            ShareContextReply.COMPLETE -> true to true
            else -> null
        }
    fun stopShareLinkContext() {
        shareNonce = null
        runCatching { port?.postMessage(JSONObject().put("type", "stopShareLinkContext").put("nonce", UUID.randomUUID().toString())) }
    }

    /** Bound to this document generation; no scan permission. Caller owns the RAM token. */
    internal suspend fun frameTiming(action:String,token:String,group:String,timeoutMs:Long=2000):Map<String,Int>? {
        require(action in setOf("Start","Snapshot","Stop"))
        val nonce=UUID.randomUUID().toString();val generation=connectionGeneration;val url=connectedUrl
        val reply=request(nonce,JSONObject().put("type","frameTiming"+action).put("nonce",nonce).put("token",token)
            .put("consent",true).put("groupId",group).put("allowLoopback",fixtureMode).put("windowMs",30000),timeoutMs)
        if(generation!=connectionGeneration||url==null||connectedUrl!=url)return null
        return FrameTimingProtocol.parse(reply,nonce,token)
    }

    suspend fun probe(timeoutMs: Long = 5_000): PageProbe? {
        val nonce = UUID.randomUUID().toString()
        val reply = request(nonce, ScanProtocol.probeRequest(nonce), timeoutMs) ?: return null
        return ScanProtocol.parseProbe(reply.optJSONObject("probe"))
    }

    /** Facebook's own identifiers of the shown group (for GroupIdentity); null when the page did not answer. */
    /** Manually refreshed count-only diagnostics. This does not authorize a scan. */
    suspend fun domDiagnosis(timeoutMs: Long = 8_000): DomDiagnosis? {
        val nonce = UUID.randomUUID().toString()
        return ScanProtocol.parseDomDiagnosis(
            request(nonce, ScanProtocol.domDiagnosisRequest(nonce), timeoutMs), nonce)
    }

    /** Count-only structure report of the shown group page. Never a scan; uses no scan permission. */
    suspend fun structureDiagnosis(groupId: String = PocPolicy.APPROVED_GROUP_ID, windowMs: Int = ScanProtocol.DIAGNOSIS_WINDOW_MS): StructureDiagnosis? {
        val nonce = UUID.randomUUID().toString()
        return ScanProtocol.parseStructureDiagnosis(
            request(nonce, ScanProtocol.structureDiagnosisRequest(nonce, groupId, allowLoopback = fixtureMode, windowMs = windowMs), windowMs + 20_000L), nonce)
    }

    /** Listener control test on a loopback page; counters only. */
    suspend fun networkControl(windowMs: Int = 3_000): Map<String, Int>? {
        val nonce = UUID.randomUUID().toString()
        return ScanProtocol.parseNetworkControl(request(nonce, ScanProtocol.networkControlRequest(nonce, windowMs = windowMs), windowMs + 15_000L), nonce)
    }

    /** DOM counts of the page after a load measurement (no text, ids or values). */
    suspend fun loadDomStats(groupId: String, allowLoopback: Boolean, timeoutMs: Long = 8_000): Map<String, Int>? {
        val nonce = UUID.randomUUID().toString()
        val message = JSONObject().put("type", "loadDomStats").put("nonce", nonce).put("groupId", groupId).put("allowLoopback", allowLoopback)
        return LoadMeasurement.parseDomStats(request(nonce, message, timeoutMs), nonce)
    }

    fun abortResponseDiagnosis() {
        runCatching { port?.postMessage(JSONObject().put("type", "abortResponseDiagnosis").put("nonce", UUID.randomUUID().toString())) }
    }

    /** One fresh explicit consent, no scan authorization, count-only result. */
    suspend fun visiblePosts(consent: Boolean, groupId: String = PocPolicy.APPROVED_GROUP_ID): String? {
        if (!consent) return null
        val nonce = UUID.randomUUID().toString()
        val reply = request(nonce, JSONObject().put("type", "visiblePosts").put("nonce", nonce)
            .put("consent", true).put("groupId", groupId)
            .put("allowLoopback", fixtureMode), 8_000) ?: return null
        return VisiblePostsProtocol.report(reply, nonce)
    }

    suspend fun mainTransport(consent: Boolean, groupId: String = PocPolicy.APPROVED_GROUP_ID, windowMs: Int = 20_000, autoScrollConsent: Boolean = false): String? {
        if (!consent) return null
        val wait=windowMs.coerceIn(1_000,20_000)
        val nonce=UUID.randomUUID().toString()
        val reply=request(nonce,JSONObject().put("type","mainTransport").put("nonce",nonce).put("consent",true)
            .put("groupId",groupId).put("windowMs",wait).put("allowLoopback",fixtureMode).put("autoScrollConsent",autoScrollConsent),wait+10_000L) ?: return null
        return MainTransportProtocol.report(reply,nonce)
    }

    suspend fun prepareResponseLoad(consent: Boolean, groupId: String, windowMs: Int, nonce: String = UUID.randomUUID().toString(), autoScrollConsent: Boolean = false, beaconConsent: Boolean = false, fastScrollConsent: Boolean = false, documentConsent: Boolean = false): String? {
        if (!consent || (beaconConsent && !fixtureMode)) return null
        val reply = request(nonce, JSONObject().put("type", "prepareResponseLoad").put("nonce", nonce)
            .put("consent", true).put("reloadConsent", true).put("documentConsent", documentConsent).put("beaconConsent", beaconConsent).put("fastScrollConsent", fastScrollConsent).put("autoScrollConsent", autoScrollConsent).put("groupId", groupId).put("allowLoopback", fixtureMode)
            .put("windowMs", windowMs.coerceIn(1_000, 25_000)), 8_000) ?: return null
        return nonce.takeIf { reply.optString("type") == "responseLoadArmed" && reply.optString("nonce") == nonce &&
            reply.optString("status") == "ARMED" && reply.keys().asSequence().toSet() == setOf("type", "nonce", "status") }
    }

    suspend fun responseDiagnosis(consent: Boolean, groupId: String = PocPolicy.APPROVED_GROUP_ID, windowMs: Int = 15_000, autoScrollConsent: Boolean = false, fastScrollConsent: Boolean = false): String? {
        if (!consent) return null
        val nonce = UUID.randomUUID().toString()
        val reply = request(nonce, JSONObject().put("type", "responseDiagnosis").put("nonce", nonce)
            .put("consent", true).put("groupId", groupId).put("allowLoopback", fixtureMode)
            .put("autoScrollConsent", autoScrollConsent).put("fastScrollConsent", fastScrollConsent).put("windowMs", windowMs.coerceIn(500, 15_000)), windowMs.coerceIn(500, 15_000) + 8_000L) ?: return null
        return ResponseProtocol.report(reply, nonce)
    }

    suspend fun groupProbe(timeoutMs: Long = 10_000): Pair<String?, List<GroupIdHit>>? {
        val nonce = UUID.randomUUID().toString()
        return ScanProtocol.parseGroupProbe(request(nonce, ScanProtocol.groupProbeRequest(nonce), timeoutMs))
    }

    suspend fun scan(request: ScanRequest, timeoutMs: Long = PocPolicy.SCAN_TIMEOUT_MS): ScanReport {
        if (port == null) return ScanProtocol.failure(ScanStatus.NOT_READY, "Brak połączenia z rozszerzeniem na tej stronie")
        val deferred = CompletableDeferred<JSONObject?>()
        pending[request.nonce] = deferred
        val sent = runCatching { port!!.postMessage(request.toJson()) }.isSuccess
        if (!sent) {
            pending.remove(request.nonce)
            return ScanProtocol.failure(ScanStatus.PORT_CLOSED)
        }
        val reply = withTimeoutOrNull(timeoutMs) { deferred.await() }
        pending.remove(request.nonce)
        return when {
            reply != null -> ScanProtocol.parseScanResult(reply, request)
            deferred.isCompleted -> ScanProtocol.failure(ScanStatus.PORT_CLOSED, "Strona zmieniła się w trakcie odczytu")
            else -> ScanProtocol.failure(ScanStatus.TIMEOUT, "Brak odpowiedzi w ${timeoutMs / 1000} s")
        }
    }

    internal suspend fun joinedGroups(nonce:String,expected:String):JoinedGroupsResult?{
        val generation=connectionGeneration
        val reply=request(nonce,JSONObject().put("type","discoverJoinedGroups").put("nonce",nonce).put("consent",true).put("fixture",fixtureMode),65_000)?:return null
        check(connectionGeneration==generation&&connectedUrl==expected){"DISCOVERY_CONTEXT_REJECTED"}
        if(reply.optString("nonce")!=nonce)return null
        if(reply.optString("status")!="OK")error(reply.optString("reason").takeIf{it.matches(Regex("[A-Z_]{1,60}"))}?:"DISCOVERY_PROTOCOL")
        return JoinedGroupsProtocol.parse(reply,nonce)
    }
    internal suspend fun profilePreview(nonce:String,source:WatcherGroup,expected:String):DesktopReply?{
        require(source.type=="PROFILE")
        val generation=connectionGeneration
        val reply=request(nonce,JSONObject().put("type","profilePreview").put("nonce",nonce).put("consent",true).put("sourceId",source.id).put("fixture",fixtureMode).put("photosConsent",viewportBridge?.capturesEnabled==true),105_000)?:return null
        check(generation==connectionGeneration&&connectedUrl==expected){"PROFILE_CONTEXT_REJECTED"}
        require(reply.keys().asSequence().toSet()==setOf("type","nonce","sourceId","status","reason","rows","stats","postTexts"))
        require(reply.getString("sourceId")==source.id&&reply.getString("nonce")==nonce)
        if(reply.optString("status")!="OK"||reply.optString("reason")!="DONE")throw ProfileReadFailure.fromReply(reply.optString("reason").takeIf{it.matches(Regex("[A-Z_]{1,60}"))}?:"PROFILE_READ_ERROR",reply)
        reply.remove("sourceId");reply.put("type","desktopPreviewResult")
        return DesktopProtocol.parse(reply,nonce,source.id,true,true)
    }
    private suspend fun request(nonce: String, message: JSONObject, timeoutMs: Long): JSONObject? {
        val current = port ?: return null
        val deferred = CompletableDeferred<JSONObject?>()
        pending[nonce] = deferred
        if (runCatching { current.postMessage(message) }.isFailure) {
            pending.remove(nonce)
            return null
        }
        return try {
            // Loopback acceptance tests can sever a REAL native port only after
            // its request is pending. No page message can install this native hook.
            if(fixtureMode&&message.optString("type")=="desktopPreview"){
                val callback=fixtureDesktopRequest;fixtureDesktopRequest=null;callback?.invoke()
            }
            withTimeoutOrNull(timeoutMs) { deferred.await() }
        } finally { pending.remove(nonce) }
    }

    fun close() {
        if(closed)return
        closed=true
        fixtureDesktopRequest=null
        boundExtension?.let{runCatching{session.webExtensionController.setMessageDelegate(it,null,PocPolicy.NATIVE_APP)}}
        boundExtension=null
        abortDesktop()
        stopShareLinkContext()
        connectedUrl = null
        // Invalidate native access immediately. The owning GeckoSession closes
        // its port; do not shut the same EventDispatcher down twice.
        port = null
        pending.values.forEach { it.complete(null) }
        pending.clear()
    }
}
