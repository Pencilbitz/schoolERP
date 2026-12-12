import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../theme.dart';
import 'face_check.dart';
import 'face_embedder.dart';
import 'face_frame.dart';
import 'face_status.dart';

// Ported from the CRM app's lib/attendance/face/face_scan_screen.dart (1.43:
// the check runs on the live preview frame, nothing to press). Only the look
// changed — the ERP's colours and Material icons for the CRM's theme. The
// server's answers are worded in face_status.dart (FaceVerification.message).

/// What the scan is doing, which is also what the screen shows.
enum ScanStage {
  starting,
  framing,
  capturing,
  processing,

  /// Waiting for the server's answer (1.43).
  checking,

  /// Saving a glasses look (1.43).
  saving,
  done,
  failed,
}

/// One face, ready to be judged: what the camera saw and the numbers made of it.
class FaceAttempt {
  const FaceAttempt({
    required this.check,
    this.imagePath,
    this.quality,
    this.descriptor,
    this.descriptorModel,
    this.manual = false,
  });

  final FaceCheck check;
  final String? imagePath;
  final double? quality;
  final List<double>? descriptor;
  final String? descriptorModel;

  /// A person pressed the shutter rather than the framing rules firing it.
  /// See [FaceCheck.livenessFor].
  final bool manual;
}

/// Asks the server whether [FaceAttempt] is the signed-in person. Throws a
/// [FaceCheckError] with words for the person when it cannot ask.
typedef FaceVerifier = Future<FaceVerification> Function(FaceAttempt attempt);

/// Saves [FaceAttempt] as a look on the person's approved face, on the
/// strength of the match [matchId]. Returns null when saved, or why not.
typedef FaceLookSaver = Future<String?> Function(String matchId, FaceAttempt attempt);

/// The result handed back to whoever pushed this screen.
class FaceScanResult {
  const FaceScanResult({
    required this.check,
    this.imagePath,
    this.quality,
    this.descriptor,
    this.descriptorModel,
    this.manual = false,
    this.verification,
    this.misses = 0,
    this.lookSaved = false,
  });

  final FaceCheck check;

  /// Whether a person pressed the shutter rather than the framing rules firing
  /// it. An automatic capture only happens when the rules were satisfied, so a
  /// failing check there is the camera reporting something real; a manual one
  /// says the person took the photograph regardless.
  final bool manual;
  final String? imagePath;
  final double? quality;

  /// The 192 numbers the server compares, or null when this handset could not
  /// compute them.
  final List<double>? descriptor;
  final String? descriptorModel;

  /// The server's answer, when this screen was given a [FaceVerifier] and
  /// asked it itself (the punch, since 1.43). Null for registration.
  final FaceVerification? verification;

  /// How many checks were refused before the one in [verification] — more
  /// than none is when glasses are worth asking about.
  final int misses;

  /// A glasses look was saved.
  final bool lookSaved;

  /// Whether there is a photograph to work with (registration).
  bool get isOk => imagePath != null;
}

enum _Phase {
  /// Proving who this is: the punch, and the first half of adding a look.
  identify,

  /// Glasses on, for the look.
  look,
}

/// The camera, for registering a face, for the face check at punch-in, and for
/// adding a glasses look.
///
/// ---------------------------------------------------------------------------
/// Registration (no [verifier])
///
/// Three deliberate photographs, each taken when the person presses the
/// button, handed back for the enrolment screen to send. Unchanged since 1.29.
///
/// ---------------------------------------------------------------------------
/// The check at punch-in ([verifier] given), since 1.43
///
/// Nothing to press. Once the face has been steady, centred and open-eyed for a
/// few frames the screen asks the server about *that frame* — no photograph,
/// no shutter, no pause — and goes straight on if the answer is yes. A no is
/// tried again on fresh frames twice more, then once with a proper photograph,
/// because on production 267 of 312 refusals in a month were the same person
/// passing within five minutes: light, angle, glasses. Only then does it stop
/// and say why. A "Take a photo instead" button appears after a few seconds for
/// a phone whose detector will not settle.
///
/// What the handset decides is still only "one live face, properly framed".
/// Whose face it is, the server decides, and it never sends the score.
///
/// ---------------------------------------------------------------------------
/// A glasses look ([lookSaver] given)
///
/// Somebody registered without glasses is refused with them on, rightly. The
/// cure is a photograph of them *with* glasses on file. So: a check without
/// glasses (skipped when [priorMatchId] is a match from the last moments), then
/// "now put your glasses on", and the frame that follows is saved against the
/// approved face — the server takes it only straight after a match, and only if
/// it still looks like the registered face (0681).
class FaceScanScreen extends StatefulWidget {
  const FaceScanScreen({
    super.key,
    this.title = 'Scan your face',
    this.purpose = 'to mark your attendance',
    this.autoCapture = true,
    this.verifier,
    this.lookSaver,
    this.priorMatchId,
  });

  final String title;
  final String purpose;

  /// Registration only: whether a well-framed face fires the shutter on its
  /// own. The check at punch-in always does.
  final bool autoCapture;

  final FaceVerifier? verifier;
  final FaceLookSaver? lookSaver;

  /// A match from moments ago, which lets a glasses look skip straight to
  /// "put your glasses on".
  final String? priorMatchId;

  @override
  State<FaceScanScreen> createState() => _FaceScanScreenState();
}

class _FaceScanScreenState extends State<FaceScanScreen>
    with WidgetsBindingObserver {
  CameraController? _camera;
  FaceDetector? _detector;

  ScanStage _stage = ScanStage.starting;
  FaceCheck _check = FaceCheck.noFace;
  String? _error;

  /// Consecutive good frames. One is not enough — a detector can find a face
  /// in a passing reflection — and a few in a row cost a fraction of a second.
  int _goodFrames = 0;

  /// For registration's automatic shutter.
  static const int _framesNeeded = 6;

  /// For the check: the server is the judge, so the frame only has to be a
  /// good one, not a long-held one.
  static const int _framesForCheck = 3;

  /// Checks on preview frames before one with a photograph.
  static const int _frameTries = 3;

  Face? _lastFace;
  Size? _lastFrameSize;
  bool _busy = false;

  _Phase _phase = _Phase.identify;
  String? _matchId;

  /// Refused checks this session, and how many of this round.
  int _misses = 0;
  int _tries = 0;

  /// A line under the guidance after a refusal.
  String? _hint;

  /// When the current framing began, for the "Take a photo instead" button.
  DateTime _framingSince = DateTime.now();
  Timer? _manualTimer;

  /// Glasses on: frames before this are ignored, so the person has time to
  /// put them on before anything is taken.
  DateTime? _lookFrom;
  Timer? _lookTimer;

  /// Time to put glasses on before anything is taken, and a redraw when it
  /// is up so the caption changes from "put them on" to the guidance.
  void _glassesIn(Duration wait) {
    _lookFrom = DateTime.now().add(wait);
    _lookTimer?.cancel();
    _lookTimer = Timer(wait + const Duration(milliseconds: 100), () {
      if (mounted) setState(() {});
    });
  }

  // ---------------------------------------------------------------------------
  // Whether this phone's preview frames can be checked at all
  //
  // The frame path was written without a handset to try it on. If on some
  // phone its frames never match — a camera that hands frames over in an
  // unexpected layout — every check there would cost three refusals before the
  // photograph that works. So the phone remembers: a frame that matched once
  // proves the path; two sessions where the frames all missed and the
  // photograph then matched, with no frame match ever, switch this phone to
  // the photograph straight away. Still nothing to press either way.
  // ---------------------------------------------------------------------------
  static const String _framesWorkKey = 'face_frames_work';
  static const String _framesMissedKey = 'face_frames_missed';

  bool _useFrames = true;
  bool _framesMissedThisTime = false;

  Future<void> _loadFrameTrust() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final works = prefs.getBool(_framesWorkKey) ?? false;
      final missed = prefs.getInt(_framesMissedKey) ?? 0;
      _useFrames = works || missed < 2;
    } catch (_) {
      _useFrames = true;
    }
  }

  Future<void> _rememberFrames({required bool worked}) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (worked) {
        await prefs.setBool(_framesWorkKey, true);
      } else if (!(prefs.getBool(_framesWorkKey) ?? false)) {
        await prefs.setInt(_framesMissedKey, (prefs.getInt(_framesMissedKey) ?? 0) + 1);
      }
    } catch (_) {}
  }

  bool get _checking => widget.verifier != null;
  bool get _learning => widget.lookSaver != null;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (_learning && widget.priorMatchId != null) {
      _matchId = widget.priorMatchId;
      _phase = _Phase.look;
      _glassesIn(const Duration(milliseconds: 2500));
    }
    unawaited(_loadFrameTrust().then((_) => _open()));
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _manualTimer?.cancel();
    _lookTimer?.cancel();
    unawaited(_camera?.dispose());
    unawaited(_detector?.close());
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final camera = _camera;
    if (camera == null || !camera.value.isInitialized) return;
    if (state == AppLifecycleState.inactive) {
      unawaited(camera.dispose());
      _camera = null;
    } else if (state == AppLifecycleState.resumed) {
      unawaited(_open());
    }
  }

  Future<void> _open() async {
    try {
      final cameras = await availableCameras();
      final front = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.front,
        orElse: () => cameras.first,
      );

      final controller = CameraController(
        front,
        ResolutionPreset.medium,
        enableAudio: false,
        imageFormatGroup: Platform.isAndroid
            ? ImageFormatGroup.nv21
            : ImageFormatGroup.bgra8888,
      );

      await controller.initialize();
      if (!mounted) return;

      _detector ??= FaceDetector(
        options: FaceDetectorOptions(
          // Eye-open probability: the cheapest liveness signal there is.
          enableClassification: true,
          enableLandmarks: false,
          enableContours: false,
          enableTracking: false,
          performanceMode: FaceDetectorMode.fast,
          minFaceSize: 0.2,
        ),
      );

      setState(() => _camera = controller);
      _startFraming();
      await controller.startImageStream(_onFrame);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _stage = ScanStage.failed;
        _error = 'The camera could not be opened. Check that the app is '
            'allowed to use it, then try again.';
      });
    }
  }

  void _startFraming() {
    _goodFrames = 0;
    _framingSince = DateTime.now();
    _manualTimer?.cancel();
    if (_checking) {
      // Rebuild once the manual button is due.
      _manualTimer = Timer(const Duration(seconds: 8), () {
        if (mounted) setState(() {});
      });
    }
    setState(() => _stage = ScanStage.framing);
  }

  Future<void> _ensureStream() async {
    final camera = _camera;
    if (camera == null || !camera.value.isInitialized) {
      await _open();
      return;
    }
    if (!camera.value.isStreamingImages) {
      try {
        await camera.startImageStream(_onFrame);
      } catch (_) {
        await _open();
      }
    }
  }

  DateTime _lastFrame = DateTime.fromMillisecondsSinceEpoch(0);

  Future<void> _onFrame(CameraImage image) async {
    if (_busy || _stage != ScanStage.framing) return;

    // Roughly five a second. A face does not move meaningfully in 200 ms.
    final now = DateTime.now();
    if (now.difference(_lastFrame) < const Duration(milliseconds: 200)) return;
    _lastFrame = now;

    _busy = true;
    try {
      final input = _toInputImage(image);
      if (input == null) return;

      final faces = await _detector!.processImage(input);

      // The box ML Kit returns is in the coordinates of the frame turned the
      // right way up — its own sample sizes its overlay that way. The frame
      // arrives sideways (720 x 480 for a portrait selfie), so judging the box
      // against the raw width and height put the "centre" somewhere the face
      // is not: a face in the middle of the circle measured as off-centre, the
      // shutter never fired on its own, and people learned to press "Take it
      // anyway". Measured against the upright size from 1.43.
      final frameSize = _uprightSize(image);
      final check = FaceRules.judge(faces, frameSize.width, frameSize.height);

      if (!mounted) return;

      _lastFace = faces.isEmpty ? null : faces.first;
      _lastFrameSize = frameSize;

      // Glasses going on: watch, but take nothing yet.
      final waiting = _lookFrom != null && now.isBefore(_lookFrom!);

      if (check.isOk && !waiting) {
        _goodFrames++;
        if (_checking || _learning) {
          final need = _phase == _Phase.look ? _framesForCheck + 1 : _framesForCheck;
          if (_goodFrames >= need) {
            if (_useFrames) {
              await _fromFrame(image, faces.first, frameSize);
            } else {
              await _capture(face: faces.first, frameSize: frameSize);
            }
            return;
          }
        } else if (widget.autoCapture && _goodFrames >= _framesNeeded) {
          await _capture(face: faces.first, frameSize: frameSize);
          return;
        }
      } else {
        _goodFrames = 0;
      }

      if (check != _check) setState(() => _check = check);
    } catch (_) {
      // A dropped frame is not worth reporting. The next one arrives in 200 ms.
    } finally {
      _busy = false;
    }
  }

  /// The camera's rotation: the clockwise turn that makes a frame upright.
  int get _rotation => _camera?.description.sensorOrientation ?? 0;

  Size _uprightSize(CameraImage image) {
    final w = image.width.toDouble();
    final h = image.height.toDouble();
    return (_rotation == 90 || _rotation == 270) ? Size(h, w) : Size(w, h);
  }

  InputImage? _toInputImage(CameraImage image) {
    final camera = _camera;
    if (camera == null) return null;

    final rotation = InputImageRotationValue.fromRawValue(
      camera.description.sensorOrientation,
    );
    final format = InputImageFormatValue.fromRawValue(image.format.raw as int);
    if (rotation == null || format == null) return null;
    if (image.planes.isEmpty) return null;

    return InputImage.fromBytes(
      bytes: image.planes.first.bytes,
      metadata: InputImageMetadata(
        size: Size(image.width.toDouble(), image.height.toDouble()),
        rotation: rotation,
        format: format,
        bytesPerRow: image.planes.first.bytesPerRow,
      ),
    );
  }

  RawFrame? _rawFrame(CameraImage image) {
    final format = switch (image.format.group) {
      ImageFormatGroup.nv21 => FrameFormat.nv21,
      ImageFormatGroup.yuv420 => FrameFormat.yuv420,
      ImageFormatGroup.bgra8888 => FrameFormat.bgra8888,
      _ => null,
    };
    if (format == null || image.planes.isEmpty) return null;
    return RawFrame(
      width: image.width,
      height: image.height,
      format: format,
      planes: [for (final p in image.planes) Uint8List.fromList(p.bytes)],
      rowStrides: [for (final p in image.planes) p.bytesPerRow],
      pixelStrides: [for (final p in image.planes) p.bytesPerPixel ?? 1],
    );
  }

  /// The check, or the look, made from the frame the detector just approved.
  Future<void> _fromFrame(CameraImage image, Face face, Size frameSize) async {
    setState(() {
      _check = FaceCheck.ok;
      _stage = _phase == _Phase.look ? ScanStage.saving : ScanStage.checking;
    });

    FrameDescription? described;
    final frame = _rawFrame(image);
    final embedder = await FaceEmbedder.instance();
    if (frame != null && embedder != null) {
      described = await embedder.describeFrame(
        frame: frame,
        rotation: _rotation,
        box: face.boundingBox,
        rollDegrees: face.headEulerAngleZ ?? 0,
      );
    }
    if (!mounted) return;

    // A phone whose frames cannot be read this way still gets its check — by
    // the photograph, exactly as before 1.43.
    if (described == null) {
      await _capture(face: face, frameSize: frameSize);
      return;
    }

    final attempt = FaceAttempt(
      check: FaceCheck.ok,
      imagePath: await _writeTemp(described.selfieJpeg),
      quality: FaceRules.quality(face, frameSize.width, frameSize.height),
      descriptor: described.descriptor,
      descriptorModel: FaceEmbedder.modelVersion,
    );
    if (!mounted) return;

    if (_phase == _Phase.look) {
      await _saveLook(attempt);
    } else {
      await _submit(attempt, fromPhoto: false);
    }
  }

  Future<String?> _writeTemp(Uint8List bytes) async {
    try {
      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/face-${DateTime.now().microsecondsSinceEpoch}.jpg');
      await file.writeAsBytes(bytes, flush: true);
      return file.path;
    } catch (_) {
      return null;
    }
  }

  /// Asks the server, and decides what happens next.
  Future<void> _submit(FaceAttempt attempt, {required bool fromPhoto}) async {
    setState(() => _stage = ScanStage.checking);

    FaceVerification? answer;
    String? trouble;
    try {
      answer = await widget.verifier!(attempt);
    } on FaceCheckError catch (error) {
      trouble = error.message;
    } catch (_) {
      trouble = 'No signal for the face check. Check your connection and try again.';
    }
    if (!mounted) return;

    if (answer == null) {
      _fail(trouble ?? 'The face check could not be asked. Try again.');
      return;
    }

    if (answer.matched) {
      if (!fromPhoto) {
        unawaited(_rememberFrames(worked: true));
      } else if (_framesMissedThisTime) {
        unawaited(_rememberFrames(worked: false));
      }
      await _matched(answer);
      return;
    }

    _misses++;
    _tries++;

    // Not something another look will change.
    if (answer.result == 'pending' && attempt.descriptor == null) {
      // Nothing to compare: the photograph had no face the model could read.
      _fail('No face could be read from that photo. Hold the phone at eye '
          'level, in good light, and try again.');
      return;
    }
    if (answer.result == 'not_enrolled' || answer.result == 'pending') {
      _fail(answer.message);
      return;
    }

    // A phone that checks by photograph gets a second photograph on its own.
    if (fromPhoto && !_useFrames && _tries < 2) {
      _hint = 'Not quite — hold still and look straight at the camera. '
          'Wearing glasses? Take them off for this check.';
      await _ensureStream();
      _startFraming();
      return;
    }

    if (!fromPhoto && _tries < _frameTries) {
      _hint = _tries == 1
          ? 'Not quite — hold still and look straight at the camera.'
          : 'Still not sure. Wearing glasses? Take them off for this check.';
      await _ensureStream();
      _startFraming();
      return;
    }

    if (!fromPhoto) {
      // One proper photograph before giving up, as the old flow always took.
      _framesMissedThisTime = true;
      await _capture(face: _lastFace, frameSize: _lastFrameSize);
      return;
    }

    _fail(_refusal(answer));
  }

  String _refusal(FaceVerification answer) {
    if (answer.result != 'no_match') return answer.message;
    return _learning
        ? 'That did not look like your registered face. Take your glasses off '
            'for this first check, then try again in good light.'
        : 'That did not look like your registered face. If you are wearing '
            'glasses, take them off and try again — once it works you can add '
            'your glasses look, so next time they can stay on. Good light helps.';
  }

  Future<void> _matched(FaceVerification answer) async {
    if (_learning && _phase == _Phase.identify) {
      // Proved who it is. Now the glasses.
      _matchId = answer.id;
      _phase = _Phase.look;
      _hint = null;
      _tries = 0;
      _glassesIn(const Duration(milliseconds: 2500));
      await _ensureStream();
      _startFraming();
      return;
    }

    setState(() => _stage = ScanStage.done);
    await Future<void>.delayed(const Duration(milliseconds: 450));
    if (!mounted) return;
    Navigator.of(context).pop(
      FaceScanResult(
        check: FaceCheck.ok,
        verification: answer,
        misses: _misses,
      ),
    );
  }

  Future<void> _saveLook(FaceAttempt attempt) async {
    final matchId = _matchId;
    if (matchId == null) {
      _fail('Check your face first, then add the look.');
      return;
    }
    setState(() => _stage = ScanStage.saving);
    String? problem;
    try {
      problem = await widget.lookSaver!(matchId, attempt);
    } catch (_) {
      problem = 'No signal. Check your connection and try again.';
    }
    if (!mounted) return;
    if (problem != null) {
      // A match too old to lean on means starting again from the check.
      if (problem.contains('three minutes') || problem.contains('first')) {
        _matchId = null;
        _phase = _Phase.identify;
        _lookFrom = null;
      }
      _fail(problem);
      return;
    }
    setState(() => _stage = ScanStage.done);
    await Future<void>.delayed(const Duration(milliseconds: 1400));
    if (!mounted) return;
    Navigator.of(context).pop(
      const FaceScanResult(check: FaceCheck.ok, lookSaved: true),
    );
  }

  void _fail(String message) {
    _manualTimer?.cancel();
    setState(() {
      _stage = ScanStage.failed;
      _error = message;
    });
  }

  /// Finds the face in a still and turns it into 192 numbers.
  ///
  /// A second detection pass rather than reusing the preview's box: the still
  /// has its own dimensions and orientation. Returns null on any failure, which
  /// every caller handles — the server records 'pending' for a check without
  /// numbers rather than guessing.
  Future<List<double>?> _describe(String path) async {
    try {
      final embedder = await FaceEmbedder.instance();
      if (embedder == null) return null;

      final faces = await _detector!.processImage(InputImage.fromFilePath(path));
      if (faces.isEmpty) return null;

      final face = faces.reduce((a, b) =>
          a.boundingBox.width * a.boundingBox.height >
                  b.boundingBox.width * b.boundingBox.height
              ? a
              : b);

      return await embedder.embedFile(
        imagePath: path,
        box: face.boundingBox,
        rollDegrees: face.headEulerAngleZ ?? 0,
      );
    } catch (error) {
      debugPrint('Could not describe the captured face: $error');
      return null;
    }
  }

  /// Takes a photograph: registration's shutter, and the check's last try.
  Future<void> _capture({Face? face, Size? frameSize, bool manual = false}) async {
    final camera = _camera;
    if (camera == null || _stage == ScanStage.capturing) return;

    setState(() => _stage = ScanStage.capturing);

    try {
      if (camera.value.isStreamingImages) {
        await camera.stopImageStream();
      }
      final shot = await camera.takePicture();

      if (!mounted) return;
      setState(() => _stage = ScanStage.processing);

      final quality = (face == null || frameSize == null)
          ? null
          : FaceRules.quality(face, frameSize.width, frameSize.height);
      final descriptor = await _describe(shot.path);
      if (!mounted) return;

      // The judgement as it actually was: a manual capture reports whatever
      // the detector last saw, and the server is told the truth.
      final check = manual ? _check : (face == null ? _check : FaceCheck.ok);
      final attempt = FaceAttempt(
        check: check,
        imagePath: shot.path,
        quality: quality,
        descriptor: descriptor,
        descriptorModel: descriptor == null ? null : FaceEmbedder.modelVersion,
        manual: manual,
      );

      if (_checking || _learning) {
        if (_phase == _Phase.look) {
          await _saveLook(attempt);
        } else {
          await _submit(attempt, fromPhoto: true);
        }
        return;
      }

      // Registration: a beat, so the capture registers as an action.
      await Future<void>.delayed(const Duration(milliseconds: 300));
      if (!mounted) return;
      setState(() => _stage = ScanStage.done);
      await Future<void>.delayed(const Duration(milliseconds: 500));
      if (!mounted) return;

      Navigator.of(context).pop(
        FaceScanResult(
          check: check,
          imagePath: shot.path,
          quality: quality,
          descriptor: descriptor,
          descriptorModel: attempt.descriptorModel,
          manual: manual,
        ),
      );
    } catch (error) {
      if (!mounted) return;
      _fail('The photograph could not be taken. Try again.');
    }
  }

  void _tryAgain() {
    setState(() {
      _stage = ScanStage.starting;
      _error = null;
      _goodFrames = 0;
      _tries = 0;
      _hint = null;
    });
    if (_phase == _Phase.look) _glassesIn(const Duration(milliseconds: 1500));
    unawaited(_reopen());
  }

  Future<void> _reopen() async {
    final camera = _camera;
    if (camera != null && camera.value.isInitialized) {
      await _ensureStream();
      if (mounted) _startFraming();
    } else {
      await _open();
    }
  }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final c = context.sr;

    return Scaffold(
      backgroundColor: c.canvas,
      appBar: AppBar(
        title: Text(widget.title,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        backgroundColor: c.canvas,
        surfaceTintColor: Colors.transparent,
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
          child: Column(
            children: [
              Expanded(child: _viewport(theme)),
              const SizedBox(height: 20),
              _caption(theme),
              const SizedBox(height: 16),
              _actions(theme),
            ],
          ),
        ),
      ),
    );
  }

  Widget _viewport(ThemeData theme) {
    final c = context.sr;
    final success = c.tone[Tone.success]!;
    if (_stage == ScanStage.done) {
      final saved = _learning && _phase == _Phase.look;
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 96,
              height: 96,
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [c.brandSolid, c.brandSolid2],
                ),
                shape: BoxShape.circle,
                boxShadow: [
                  BoxShadow(
                    blurRadius: 18,
                    offset: const Offset(0, 8),
                    color: c.brandSolid.withValues(alpha: 0.35),
                  ),
                ],
              ),
              child: const Icon(Icons.check_rounded, size: 48, color: Colors.white),
            ),
            const SizedBox(height: 20),
            Text(
              saved
                  ? 'Glasses look saved'
                  : _checking
                      ? 'It is you'
                      : 'Photo taken',
              style: theme.textTheme.headlineSmall,
            ),
            if (saved) ...[
              const SizedBox(height: 8),
              Text(
                'Next time the check works with your glasses on.',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium?.copyWith(color: c.muted),
              ),
            ],
          ],
        ),
      );
    }

    if (_stage == ScanStage.failed) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.warning_amber_rounded, size: 44, color: c.tone[Tone.destructive]),
            const SizedBox(height: 16),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 24),
              child: Text(
                _error ?? 'Something went wrong.',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium,
              ),
            ),
          ],
        ),
      );
    }

    final camera = _camera;
    if (camera == null || !camera.value.isInitialized) {
      return const Center(child: CircularProgressIndicator());
    }

    final busy = _stage == ScanStage.processing ||
        _stage == ScanStage.capturing ||
        _stage == ScanStage.checking ||
        _stage == ScanStage.saving;

    return LayoutBuilder(
      builder: (context, constraints) {
        final side = math.min(constraints.maxWidth, constraints.maxHeight * 0.86);
        final oval = BorderRadius.all(Radius.elliptical(side / 2, side * 0.59));
        return Center(
          child: SizedBox(
            width: side,
            height: side * 1.18,
            child: Stack(
              fit: StackFit.expand,
              children: [
                ClipRRect(
                  borderRadius: oval,
                  child: FittedBox(
                    fit: BoxFit.cover,
                    child: SizedBox(
                      width: camera.value.previewSize?.height ?? side,
                      height: camera.value.previewSize?.width ?? side,
                      child: CameraPreview(camera),
                    ),
                  ),
                ),
                IgnorePointer(
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 250),
                    decoration: BoxDecoration(
                      borderRadius: oval,
                      border: Border.all(
                        // Green when it is happy, before anything happens, so
                        // somebody can see they have got it right.
                        color: _check.isOk || busy ? success : c.cardLine,
                        width: _check.isOk || busy ? 4 : 2,
                      ),
                    ),
                  ),
                ),
                if (busy)
                  Container(
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.30),
                      borderRadius: oval,
                    ),
                    child: const Center(
                      child: CircularProgressIndicator(color: Colors.white),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  bool get _glassesGoingOn =>
      _phase == _Phase.look && _lookFrom != null && DateTime.now().isBefore(_lookFrom!);

  Widget _caption(ThemeData theme) {
    final String text;
    String? sub;
    switch (_stage) {
      case ScanStage.starting:
        text = 'Opening the camera…';
      case ScanStage.framing:
        if (_phase == _Phase.look) {
          text = _glassesGoingOn ? 'Now put your glasses on' : _check.guidance;
          sub = 'Keep looking at the camera with your glasses on. '
              'It saves the look by itself.';
        } else if (_learning) {
          text = _check.isOk ? 'Hold still' : 'Take your glasses off';
          sub = 'First it checks it is you without them — nothing to press.';
        } else if (_checking) {
          text = _check.guidance;
          sub = _hint ?? 'Look at the camera. It checks it is you by itself.';
        } else {
          text = _check.guidance;
          sub = 'Line your face up inside the circle ${widget.purpose}.';
        }
      case ScanStage.capturing:
        text = 'Hold still';
      case ScanStage.processing:
        text = 'Checking the photo…';
      case ScanStage.checking:
        text = 'Checking it is you…';
      case ScanStage.saving:
        text = 'Saving your glasses look…';
      case ScanStage.done:
        text = '';
      case ScanStage.failed:
        text = '';
    }

    if (text.isEmpty) return const SizedBox(height: 24);

    return Column(
      children: [
        Text(
          text,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
        ),
        if (sub != null) ...[
          const SizedBox(height: 6),
          Text(
            sub,
            textAlign: TextAlign.center,
            style: theme.textTheme.bodySmall?.copyWith(
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ],
      ],
    );
  }

  Widget _actions(ThemeData theme) {
    if (_stage == ScanStage.failed) {
      return Column(
        children: [
          SizedBox(
            height: 52,
            width: double.infinity,
            child: FilledButton(
              onPressed: _tryAgain,
              child: const Text('Try again'),
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            height: 48,
            width: double.infinity,
            child: OutlinedButton(
              onPressed: () => Navigator.of(context).pop(
                FaceScanResult(check: _check, misses: _misses),
              ),
              child: const Text('Back'),
            ),
          ),
        ],
      );
    }

    final ready = _stage == ScanStage.framing;

    // Registration: the shutter is the job, so it is always there.
    //
    // The check: nothing to press. A "Take a photo instead" appears only after
    // a few seconds without a good frame — a dim office, a front lens ML Kit
    // reads differently — so nobody is left with a camera and no way forward.
    final manualDue = !(_checking || _learning) ||
        DateTime.now().difference(_framingSince) > const Duration(seconds: 8);
    final showManual = ready && manualDue && !_glassesGoingOn;

    return Column(
      children: [
        if (!(_checking || _learning) || showManual) ...[
          SizedBox(
            height: 52,
            width: double.infinity,
            child: FilledButton.icon(
              onPressed: showManual
                  ? () => unawaited(_capture(
                        face: _lastFace,
                        frameSize: _lastFrameSize,
                        manual: true,
                      ))
                  : null,
              icon: const Icon(Icons.photo_camera_outlined),
              label: Text((_checking || _learning)
                  ? 'Take a photo instead'
                  : (_check.isOk ? 'Take the photo' : 'Take it anyway')),
            ),
          ),
          const SizedBox(height: 10),
        ],
        SizedBox(
          height: 48,
          width: double.infinity,
          child: OutlinedButton(
            onPressed: ready || _stage == ScanStage.starting
                ? () => Navigator.of(context).pop(
                      FaceScanResult(check: _check, misses: _misses),
                    )
                : null,
            child: const Text('Cancel'),
          ),
        ),
      ],
    );
  }
}
