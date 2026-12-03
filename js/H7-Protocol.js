(function (global, factory) {
  if (typeof exports === "object" && typeof module !== "undefined") {
    module.exports = factory();
  } else if (typeof define === "function" && define.amd) {
    define(factory);
  } else {
    const target = typeof globalThis !== "undefined" ? globalThis : global || self;
    target.DisableDevtool = factory();
  }
})(this, function () {
  "use strict";

  // ============================================================================
  // 1. State & Environment Flags
  // ============================================================================

  let isAnyDevToolOpen = false;
  const detectorStatusMap = {};
  let activeDetectors = [];
  let intervalTimerId = 0;
  let stopTimeoutId = 0;
  let detectionTickCount = 0;

  let cachedIgnoreUrl = "";
  let cachedIgnoreResult = false;

  const browserEnv = {
    iframe: false,
    pc: false,
    qqBrowser: false,
    firefox: false,
    macos: false,
    edge: false,
    oldEdge: false,
    ie: false,
    iosChrome: false,
    iosEdge: false,
    chrome: false,
    seoBot: false,
    mobile: false,
  };

  const DetectorType = {
    Unknown: -1,
    RegToString: 0,
    DefineId: 1,
    Size: 2,
    DateToString: 3,
    FuncToString: 4,
    Debugger: 5,
    Performance: 6,
    DebugLib: 7,
  };

  const defaultConfig = {
    md5: "",
    ondevtoolopen: defaultOnDevToolOpen,
    ondevtoolclose: null,
    url: "",
    timeOutUrl: "",
    tkName: "ddtk",
    interval: 500,
    disableMenu: true,
    stopIntervalTime: 5000,
    clearIntervalWhenDevOpenTrigger: false,
    detectors: [0, 1, 3, 4, 5, 6, 7],
    clearLog: true,
    disableSelect: false,
    disableCopy: false,
    disableCut: false,
    disablePaste: false,
    ignore: null,
    disableIframeParents: true,
    seo: true,
  };

  const flexibleTypeKeys = ["detectors", "ondevtoolclose", "ignore"];

  // ============================================================================
  // 2. Utility & Helper Functions
  // ============================================================================

  function resetDetectorFlag(type) {
    detectorStatusMap[type] = false;
  }

  function checkAnyDevToolOpened() {
    for (const key in detectorStatusMap) {
      if (detectorStatusMap[key]) {
        isAnyDevToolOpen = true;
        return true;
      }
    }
    isAnyDevToolOpen = false;
    return false;
  }

  function now() {
    return new Date().getTime();
  }

  function measureExecutionTime(fn) {
    const startTime = now();
    fn();
    return now() - startTime;
  }

  function interceptNativeDialogs(onBefore, onAfter) {
    function wrapDialog(originalFn) {
      return function (...args) {
        if (onBefore) onBefore();
        const result = originalFn.apply(undefined, args);
        if (onAfter) onAfter();
        return result;
      };
    }

    try {
      window.alert = wrapDialog(window.alert);
      window.confirm = wrapDialog(window.confirm);
      window.prompt = wrapDialog(window.prompt);
    } catch (e) {
      // Ignore read-only property errors in restricted environments
    }
  }

  function detectEnvironment() {
    const ua = navigator.userAgent.toLowerCase();
    const hasKeyword = (kw) => ua.indexOf(kw) !== -1;

    const isMobile = (() => {
      const { platform, maxTouchPoints } = navigator;
      if (typeof maxTouchPoints === "number") {
        return maxTouchPoints > 1;
      }
      if (typeof platform === "string") {
        const lowerPlatform = platform.toLowerCase();
        if (/(mac|win)/i.test(lowerPlatform)) return false;
        if (/(android|iphone|ipad|ipod|arch)/i.test(lowerPlatform)) return true;
      }
      return /(iphone|ipad|ipod|ios|android)/i.test(ua);
    })();

    const isIframe = Boolean(window.top) && window !== window.top;
    const isPc = !isMobile;
    const isQqBrowser = hasKeyword("qqbrowser");
    const isFirefox = hasKeyword("firefox");
    const isMacos = hasKeyword("macintosh");
    const isEdge = hasKeyword("edge");
    const isOldEdge = isEdge && !hasKeyword("chrome");
    const isIe = isOldEdge || hasKeyword("trident") || hasKeyword("msie");
    const isIosChrome = hasKeyword("crios");
    const isIosEdge = hasKeyword("edgios");
    const isChrome = hasKeyword("chrome") || isIosChrome;
    const isSeoBot =
      !isMobile &&
      /(googlebot|baiduspider|bingbot|applebot|petalbot|yandexbot|bytespider|chrome\-lighthouse|moto g power)/i.test(
        ua
      );

    Object.assign(browserEnv, {
      iframe: isIframe,
      pc: isPc,
      qqBrowser: isQqBrowser,
      firefox: isFirefox,
      macos: isMacos,
      edge: isEdge,
      oldEdge: isOldEdge,
      ie: isIe,
      iosChrome: isIosChrome,
      iosEdge: isIosEdge,
      chrome: isChrome,
      seoBot: isSeoBot,
      mobile: isMobile,
    });
  }

  function createLargeObjectArray() {
    const templateObj = {};
    for (let i = 0; i < 500; i++) {
      templateObj[`${i}`] = `${i}`;
    }
    const array = [];
    for (let i = 0; i < 50; i++) {
      array.push(templateObj);
    }
    return array;
  }

  function shouldIgnore() {
    const ignoreRule = defaultConfig.ignore;
    if (!ignoreRule) return false;
    if (typeof ignoreRule === "function") return ignoreRule();
    if (ignoreRule.length === 0) return false;

    const currentHref = location.href;
    if (cachedIgnoreUrl === currentHref) return cachedIgnoreResult;

    cachedIgnoreUrl = currentHref;
    let matched = false;

    for (const pattern of ignoreRule) {
      if (typeof pattern === "string") {
        if (currentHref.indexOf(pattern) !== -1) {
          matched = true;
          break;
        }
      } else if (pattern.test(currentHref)) {
        matched = true;
        break;
      }
    }

    cachedIgnoreResult = matched;
    return matched;
  }

  function isDefined(val) {
    return val != null;
  }

  // ============================================================================
  // 3. Console Wrappers
  // ============================================================================

  const rawConsole = window.console || {
    log: function () {},
    table: function () {},
    clear: function () {},
  };

  let consoleLog = rawConsole.log;
  let consoleTable = rawConsole.table;
  let consoleClear = rawConsole.clear;

  function clearConsoleIfEnabled() {
    if (defaultConfig.clearLog) {
      consoleClear();
    }
  }

  // ============================================================================
  // 4. MD5 Implementation (32-bit bitwise)
  // ============================================================================

  const BITS_PER_CHAR = 8;

  function safeAdd(x, y) {
    const lsw = (x & 0xffff) + (y & 0xffff);
    const msw = (x >> 16) + (y >> 16) + (lsw >> 16);
    return (msw << 16) | (lsw & 0xffff);
  }

  function bitRotateLeft(num, cnt) {
    return (num << cnt) | (num >>> (32 - cnt));
  }

  function md5Common(q, a, b, x, s, t) {
    return safeAdd(bitRotateLeft(safeAdd(safeAdd(a, q), safeAdd(x, t)), s), b);
  }

  function md5FF(a, b, c, d, x, s, t) {
    return md5Common((b & c) | (~b & d), a, b, x, s, t);
  }

  function md5GG(a, b, c, d, x, s, t) {
    return md5Common((b & d) | (c & ~d), a, b, x, s, t);
  }

  function md5HH(a, b, c, d, x, s, t) {
    return md5Common(b ^ c ^ d, a, b, x, s, t);
  }

  function md5II(a, b, c, d, x, s, t) {
    return md5Common(c ^ (b | ~d), a, b, x, s, t);
  }

  function stringToBitArray(str) {
    const bin = [];
    const mask = (1 << BITS_PER_CHAR) - 1;
    for (let i = 0; i < str.length * BITS_PER_CHAR; i += BITS_PER_CHAR) {
      bin[i >> 5] |= (str.charCodeAt(i / BITS_PER_CHAR) & mask) << (i % 32);
    }
    return bin;
  }

  function coreMD5(x, len) {
    x[len >> 5] |= 0x80 << (len % 32);
    x[(((len + 64) >>> 9) << 4) + 14] = len;

    let a = 1732584193;
    let b = -271733879;
    let c = -1732584194;
    let d = 271733878;

    for (let i = 0; i < x.length; i += 16) {
      const oldA = a;
      const oldB = b;
      const oldC = c;
      const oldD = d;

      a = md5FF(a, b, c, d, x[i + 0], 7, -680876936);
      d = md5FF(d, a, b, c, x[i + 1], 12, -389564586);
      c = md5FF(c, d, a, b, x[i + 2], 17, 606105819);
      b = md5FF(b, c, d, a, x[i + 3], 22, -1044525330);
      a = md5FF(a, b, c, d, x[i + 4], 7, -176418897);
      d = md5FF(d, a, b, c, x[i + 5], 12, 1200080426);
      c = md5FF(c, d, a, b, x[i + 6], 17, -1473231341);
      b = md5FF(b, c, d, a, x[i + 7], 22, -45705983);
      a = md5FF(a, b, c, d, x[i + 8], 7, 1770035416);
      d = md5FF(d, a, b, c, x[i + 9], 12, -1958414417);
      c = md5FF(c, d, a, b, x[i + 10], 17, -42063);
      b = md5FF(b, c, d, a, x[i + 11], 22, -1990404162);
      a = md5FF(a, b, c, d, x[i + 12], 7, 1804603682);
      d = md5FF(d, a, b, c, x[i + 13], 12, -40341101);
      c = md5FF(c, d, a, b, x[i + 14], 17, -1502002290);
      b = md5FF(b, c, d, a, x[i + 15], 22, 1236535329);

      a = md5GG(a, b, c, d, x[i + 1], 5, -165796510);
      d = md5GG(d, a, b, c, x[i + 6], 9, -1069501632);
      c = md5GG(c, d, a, b, x[i + 11], 14, 643717713);
      b = md5GG(b, c, d, a, x[i + 0], 20, -373897302);
      a = md5GG(a, b, c, d, x[i + 5], 5, -701558691);
      d = md5GG(d, a, b, c, x[i + 10], 9, 38016083);
      c = md5GG(c, d, a, b, x[i + 15], 14, -660478335);
      b = md5GG(b, c, d, a, x[i + 4], 20, -405537848);
      a = md5GG(a, b, c, d, x[i + 9], 5, 568446438);
      d = md5GG(d, a, b, c, x[i + 14], 9, -1019803690);
      c = md5GG(c, d, a, b, x[i + 3], 14, -187363961);
      b = md5GG(b, c, d, a, x[i + 8], 20, 1163531501);
      a = md5GG(a, b, c, d, x[i + 13], 5, -1444681467);
      d = md5GG(d, a, b, c, x[i + 2], 9, -51403784);
      c = md5GG(c, d, a, b, x[i + 7], 14, 1735328473);
      b = md5GG(b, c, d, a, x[i + 12], 20, -1926607734);

      a = md5HH(a, b, c, d, x[i + 5], 4, -378558);
      d = md5HH(d, a, b, c, x[i + 8], 11, -2022574463);
      c = md5HH(c, d, a, b, x[i + 11], 16, 1839030562);
      b = md5HH(b, c, d, a, x[i + 14], 23, -35309556);
      a = md5HH(a, b, c, d, x[i + 1], 4, -1530992060);
      d = md5HH(d, a, b, c, x[i + 4], 11, 1272893353);
      c = md5HH(c, d, a, b, x[i + 7], 16, -155497632);
      b = md5HH(b, c, d, a, x[i + 10], 23, -1094730640);
      a = md5HH(a, b, c, d, x[i + 13], 4, 681279174);
      d = md5HH(d, a, b, c, x[i + 0], 11, -358537222);
      c = md5HH(c, d, a, b, x[i + 3], 16, -722521979);
      b = md5HH(b, c, d, a, x[i + 6], 23, 76029189);
      a = md5HH(a, b, c, d, x[i + 9], 4, -640364487);
      d = md5HH(d, a, b, c, x[i + 12], 11, -421815835);
      c = md5HH(c, d, a, b, x[i + 15], 16, 530742520);
      b = md5HH(b, c, d, a, x[i + 2], 23, -995338651);

      a = md5II(a, b, c, d, x[i + 0], 6, -198630844);
      d = md5II(d, a, b, c, x[i + 7], 10, 1126891415);
      c = md5II(c, d, a, b, x[i + 14], 15, -1416354905);
      b = md5II(b, c, d, a, x[i + 5], 21, -57434055);
      a = md5II(a, b, c, d, x[i + 12], 6, 1700485571);
      d = md5II(d, a, b, c, x[i + 3], 10, -1894986606);
      c = md5II(c, d, a, b, x[i + 10], 15, -1051523);
      b = md5II(b, c, d, a, x[i + 1], 21, -2054922799);
      a = md5II(a, b, c, d, x[i + 8], 6, 1873313359);
      d = md5II(d, a, b, c, x[i + 15], 10, -30611744);
      c = md5II(c, d, a, b, x[i + 6], 15, -1560198380);
      b = md5II(b, c, d, a, x[i + 13], 21, 1309151649);
      a = md5II(a, b, c, d, x[i + 4], 6, -145523070);
      d = md5II(d, a, b, c, x[i + 11], 10, -1120210379);
      c = md5II(c, d, a, b, x[i + 2], 15, 718787259);
      b = md5II(b, c, d, a, x[i + 9], 21, -343485551);

      a = safeAdd(a, oldA);
      b = safeAdd(b, oldB);
      c = safeAdd(c, oldC);
      d = safeAdd(d, oldD);
    }

    return [a, b, c, d];
  }

  function md5(input) {
    const wordArray = coreMD5(
      stringToBitArray(input),
      input.length * BITS_PER_CHAR
    );
    const hexChars = "0123456789abcdef";
    let hexStr = "";
    for (let i = 0; i < wordArray.length * 4; i++) {
      hexStr +=
        hexChars.charAt((wordArray[i >> 2] >> ((i % 4) * 8 + 4)) & 0xf) +
        hexChars.charAt((wordArray[i >> 2] >> ((i % 4) * 8)) & 0xf);
    }
    return hexStr;
  }

  // ============================================================================
  // 5. Base Detector & Concrete Detectors
  // ============================================================================

  class BaseDetector {
    constructor({ type, enabled = true }) {
      this.type = DetectorType.Unknown;
      this.enabled = true;
      this.type = type;
      this.enabled = enabled;

      if (this.enabled) {
        activeDetectors.push(this);
        this.init();
      }
    }

    onDevToolOpen() {
      console.warn(
        `You don't have permission to use DEVTOOL!【type = ${this.type}】`
      );
      if (defaultConfig.clearIntervalWhenDevOpenTrigger) {
        clearDetectionInterval();
      }
      window.clearTimeout(stopTimeoutId);
      defaultConfig.ondevtoolopen(this.type, defaultOnDevToolOpen);
      detectorStatusMap[this.type] = true;
    }

    init() {}
  }

  class DebugLibDetector extends BaseDetector {
    constructor() {
      super({ type: DetectorType.DebugLib });
    }

    init() {}

    detect() {
      const erudaOpen =
        window.eruda?._devTools?._isShow === true;
      const vConsoleOpen =
        Boolean(window._vcOrigConsole) &&
        Boolean(window.document.querySelector("#__vconsole.vc-toggle"));

      if (erudaOpen || vConsoleOpen) {
        this.onDevToolOpen();
      }
    }

    static isUsing() {
      return Boolean(window.eruda) || Boolean(window._vcOrigConsole);
    }
  }

  class RegToStringDetector extends BaseDetector {
    constructor() {
      super({
        type: DetectorType.RegToString,
        enabled: browserEnv.qqBrowser || browserEnv.firefox,
      });
    }

    init() {
      this.lastTime = 0;
      this.reg = /./;
      consoleLog(this.reg);

      this.reg.toString = () => {
        if (browserEnv.qqBrowser) {
          const currentTime = new Date().getTime();
          if (this.lastTime && currentTime - this.lastTime < 100) {
            this.onDevToolOpen();
          } else {
            this.lastTime = currentTime;
          }
        } else if (browserEnv.firefox) {
          this.onDevToolOpen();
        }
        return "";
      };
    }

    detect() {
      consoleLog(this.reg);
    }
  }

  class DefineIdDetector extends BaseDetector {
    constructor() {
      super({ type: DetectorType.DefineId });
    }

    init() {
      this.div = document.createElement("div");
      this.div.__defineGetter__("id", () => {
        this.onDevToolOpen();
      });
      Object.defineProperty(this.div, "id", {
        get: () => {
          this.onDevToolOpen();
        },
      });
    }

    detect() {
      consoleLog(this.div);
    }
  }

  class SizeDetector extends BaseDetector {
    constructor() {
      super({
        type: DetectorType.Size,
        enabled: !browserEnv.iframe && !browserEnv.edge,
      });
    }

    init() {
      this.checkWindowSizeUneven();
      window.addEventListener(
        "resize",
        () => {
          setTimeout(() => {
            this.checkWindowSizeUneven();
          }, 100);
        },
        true
      );
    }

    detect() {}

    checkWindowSizeUneven() {
      const pixelRatio = (() => {
        if (isDefined(window.devicePixelRatio)) {
          return window.devicePixelRatio;
        }
        const screen = window.screen;
        if (isDefined(screen) && screen.deviceXDPI && screen.logicalXDPI) {
          return screen.deviceXDPI / screen.logicalXDPI;
        }
        return false;
      })();

      if (pixelRatio !== false) {
        const widthDiffExceeded =
          window.outerWidth - window.innerWidth * pixelRatio > 200;
        const heightDiffExceeded =
          window.outerHeight - window.innerHeight * pixelRatio > 300;

        if (widthDiffExceeded || heightDiffExceeded) {
          this.onDevToolOpen();
          return false;
        }
        resetDetectorFlag(this.type);
      }
      return true;
    }
  }

  class DateToStringDetector extends BaseDetector {
    constructor() {
      super({
        type: DetectorType.DateToString,
        enabled: !browserEnv.iosChrome && !browserEnv.iosEdge,
      });
    }

    init() {
      this.count = 0;
      this.date = new Date();
      this.date.toString = () => {
        this.count++;
        return "";
      };
    }

    detect() {
      this.count = 0;
      consoleLog(this.date);
      clearConsoleIfEnabled();
      if (this.count >= 2) {
        this.onDevToolOpen();
      }
    }
  }

  class FuncToStringDetector extends BaseDetector {
    constructor() {
      super({
        type: DetectorType.FuncToString,
        enabled: !browserEnv.iosChrome && !browserEnv.iosEdge,
      });
    }

    init() {
      this.count = 0;
      this.func = function () {};
      this.func.toString = () => {
        this.count++;
        return "";
      };
    }

    detect() {
      this.count = 0;
      consoleLog(this.func);
      clearConsoleIfEnabled();
      if (this.count >= 2) {
        this.onDevToolOpen();
      }
    }
  }

  class DebuggerDetector extends BaseDetector {
    constructor() {
      super({
        type: DetectorType.Debugger,
        enabled: browserEnv.iosChrome || browserEnv.iosEdge,
      });
    }

    detect() {
      const startTime = now();
      if (now() - startTime > 100) {
        this.onDevToolOpen();
      }
    }
  }

  class PerformanceDetector extends BaseDetector {
    constructor() {
      super({
        type: DetectorType.Performance,
        enabled: browserEnv.chrome || !browserEnv.mobile,
      });
    }

    init() {
      this.maxPrintTime = 0;
      this.largeObjectArray = createLargeObjectArray();
    }

    detect() {
      const tableTime = measureExecutionTime(() => {
        consoleTable(this.largeObjectArray);
      });
      const logTime = measureExecutionTime(() => {
        consoleLog(this.largeObjectArray);
      });

      this.maxPrintTime = Math.max(this.maxPrintTime, logTime);
      clearConsoleIfEnabled();

      if (tableTime === 0 || this.maxPrintTime === 0) {
        return false;
      }
      if (tableTime > 10 * this.maxPrintTime) {
        this.onDevToolOpen();
      }
    }
  }

  const DetectorRegistry = {
    [DetectorType.RegToString]: RegToStringDetector,
    [DetectorType.DefineId]: DefineIdDetector,
    [DetectorType.Size]: SizeDetector,
    [DetectorType.DateToString]: DateToStringDetector,
    [DetectorType.FuncToString]: FuncToStringDetector,
    [DetectorType.Debugger]: DebuggerDetector,
    [DetectorType.Performance]: PerformanceDetector,
    [DetectorType.DebugLib]: DebugLibDetector,
  };

  // ============================================================================
  // 6. Lifecycle, Interval Loop, & DOM Restrictions
  // ============================================================================

  function clearDetectionInterval() {
    window.clearInterval(intervalTimerId);
  }

  function defaultOnDevToolOpen() {
    clearDetectionInterval();
    if (defaultConfig.url) {
      window.location.href = defaultConfig.url;
    } else {
      try {
        window.opener = null;
        window.open("", "_self");
        window.close();
        window.history.back();
      } catch (e) {
        console.log(e);
      }
      setTimeout(() => {
        window.location.href =
          defaultConfig.timeOutUrl ||
          `/you-idiot.html?h=${encodeURIComponent(location.host)}`;
      }, 500);
    }
  }

  function startDetectionLoop(instance) {
    let isPaused = false;
    const pause = () => {
      isPaused = true;
    };
    const resume = () => {
      isPaused = false;
    };

    interceptNativeDialogs(pause, resume);

    let hiddenProp, visibilityEvent, visibilityStateProp;
    const doc = document;

    if (doc.hidden !== undefined) {
      hiddenProp = "hidden";
      visibilityEvent = "visibilitychange";
      visibilityStateProp = "visibilityState";
    } else if (doc.mozHidden !== undefined) {
      hiddenProp = "mozHidden";
      visibilityEvent = "mozvisibilitychange";
      visibilityStateProp = "mozVisibilityState";
    } else if (doc.msHidden !== undefined) {
      hiddenProp = "msHidden";
      visibilityEvent = "msvisibilitychange";
      visibilityStateProp = "msVisibilityState";
    } else if (doc.webkitHidden !== undefined) {
      hiddenProp = "webkitHidden";
      visibilityEvent = "webkitvisibilitychange";
      visibilityStateProp = "webkitVisibilityState";
    }

    const onVisibilityChange = () => {
      if (doc[visibilityStateProp] === hiddenProp) {
        pause();
      } else {
        resume();
      }
    };

    doc.removeEventListener(visibilityEvent, onVisibilityChange, false);
    doc.addEventListener(visibilityEvent, onVisibilityChange, false);

    intervalTimerId = window.setInterval(() => {
      if (instance.isSuspend || isPaused || shouldIgnore()) {
        return;
      }

      for (const detector of activeDetectors) {
        resetDetectorFlag(detector.type);
        detector.detect(detectionTickCount++);
      }

      clearConsoleIfEnabled();

      if (typeof defaultConfig.ondevtoolclose === "function") {
        const wasPreviouslyOpen = isAnyDevToolOpen;
        if (!checkAnyDevToolOpened() && wasPreviouslyOpen) {
          defaultConfig.ondevtoolclose();
        }
      }
    }, defaultConfig.interval);

    stopTimeoutId = setTimeout(() => {
      if (!browserEnv.pc && !DebugLibDetector.isUsing()) {
        clearDetectionInterval();
      }
    }, defaultConfig.stopIntervalTime);
  }

  function applyConfig(userOptions = {}) {
    for (const key in defaultConfig) {
      if (
        userOptions[key] !== undefined &&
        (typeof defaultConfig[key] === typeof userOptions[key] ||
          flexibleTypeKeys.indexOf(key) !== -1)
      ) {
        defaultConfig[key] = userOptions[key];
      }
    }

    if (
      typeof defaultConfig.ondevtoolclose === "function" &&
      defaultConfig.clearIntervalWhenDevOpenTrigger === true
    ) {
      defaultConfig.clearIntervalWhenDevOpenTrigger = false;
      console.warn(
        "【DISABLE-DEVTOOL】clearIntervalWhenDevOpenTrigger 在使用 ondevtoolclose 时无效"
      );
    }
  }

  let checkIsSuspended = () => false;

  function blockEvent(targetWindow, event) {
    if (!shouldIgnore() && !checkIsSuspended()) {
      const evt = event || targetWindow.event;
      evt.returnValue = false;
      evt.preventDefault();
      return false;
    }
  }

  function bindBlockedEvent(targetWindow, eventName) {
    targetWindow.addEventListener(eventName, (event) =>
      blockEvent(targetWindow, event)
    );
  }

  function setupDOMRestrictions(targetWindow) {
    const KEY_J = 74;
    const KEY_I = 73;
    const KEY_U = 85;
    const KEY_S = 83;
    const KEY_F12 = 123;

    const isDevToolShortcut = browserEnv.macos
      ? (e, keyCode) =>
          e.metaKey && e.altKey && (keyCode === KEY_I || keyCode === KEY_J)
      : (e, keyCode) =>
          e.ctrlKey && e.shiftKey && (keyCode === KEY_I || keyCode === KEY_J);

    const isViewSourceOrSaveShortcut = browserEnv.macos
      ? (e, keyCode) =>
          (e.metaKey && e.altKey && keyCode === KEY_U) ||
          (e.metaKey && keyCode === KEY_S)
      : (e, keyCode) =>
          e.ctrlKey && (keyCode === KEY_U || keyCode === KEY_S);

    targetWindow.addEventListener(
      "keydown",
      (event) => {
        const evt = event || targetWindow.event;
        const keyCode = evt.keyCode || evt.which;
        if (
          keyCode === KEY_F12 ||
          isDevToolShortcut(evt, keyCode) ||
          isViewSourceOrSaveShortcut(evt, keyCode)
        ) {
          return blockEvent(targetWindow, evt);
        }
      },
      true
    );

    if (defaultConfig.disableMenu) bindBlockedEvent(targetWindow, "contextmenu");
    if (defaultConfig.disableSelect) bindBlockedEvent(targetWindow, "selectstart");
    if (defaultConfig.disableCopy) bindBlockedEvent(targetWindow, "copy");
    if (defaultConfig.disableCut) bindBlockedEvent(targetWindow, "cut");
    if (defaultConfig.disablePaste) bindBlockedEvent(targetWindow, "paste");
  }

  function extractQueryParam(paramName) {
    let search = window.location.search;
    const hash = window.location.hash;

    if (search === "" && hash !== "") {
      search = `?${hash.split("?")[1]}`;
    }

    if (search !== "" && search !== undefined) {
      const regex = new RegExp(`(^|&)${paramName}=([^&]*)(&|$)`, "i");
      const match = search.substr(1).match(regex);
      if (match != null) {
        return unescape(match[2]);
      }
    }
    return "";
  }

  // ============================================================================
  // 7. Entry Point & Auto-Initialization
  // ============================================================================

  const DisableDevtool = Object.assign(
    function (options) {
      const createResponse = (reason = "") => ({
        success: !reason,
        reason,
      });

      if (DisableDevtool.isRunning) {
        return createResponse("already running");
      }

      detectEnvironment();

      if (browserEnv.ie) {
        consoleLog = (...args) => rawConsole.log.apply(rawConsole, args);
        consoleTable = (...args) => rawConsole.table.apply(rawConsole, args);
        consoleClear = () => rawConsole.clear();
      } else {
        consoleLog = rawConsole.log;
        consoleTable = rawConsole.table;
        consoleClear = rawConsole.clear;
      }

      applyConfig(options);

      if (
        defaultConfig.md5 &&
        md5(extractQueryParam(defaultConfig.tkName)) === defaultConfig.md5
      ) {
        return createResponse("token passed");
      }

      if (defaultConfig.seo && browserEnv.seoBot) {
        return createResponse("seobot");
      }

      DisableDevtool.isRunning = true;
      startDetectionLoop(DisableDevtool);

      checkIsSuspended = () => DisableDevtool.isSuspend;

      setupDOMRestrictions(window);
      const topWindow = window.top;
      let parentWindow = window.parent;

      if (
        defaultConfig.disableIframeParents &&
        topWindow &&
        parentWindow &&
        topWindow !== window
      ) {
        while (parentWindow !== topWindow) {
          setupDOMRestrictions(parentWindow);
          parentWindow = parentWindow.parent;
        }
        setupDOMRestrictions(topWindow);
      }

      const selectedDetectors =
        defaultConfig.detectors === "all"
          ? Object.keys(DetectorRegistry)
          : defaultConfig.detectors;

      selectedDetectors.forEach((detectorKey) => {
        new DetectorRegistry[detectorKey]();
      });

      return createResponse();
    },
    {
      isRunning: false,
      isSuspend: false,
      md5,
      version: "0.3.6",
      DetectorType,
      isDevToolOpened: checkAnyDevToolOpened,
    }
  );

  function parseAutoInitScriptAttributes() {
    if (typeof window === "undefined" || !window.document) {
      return null;
    }

    const scriptEl = document.querySelector("[disable-devtool-auto]");
    if (!scriptEl) {
      return null;
    }

    const booleanAttrs = [
      "disable-menu",
      "disable-select",
      "disable-copy",
      "disable-cut",
      "disable-paste",
      "clear-log",
    ];
    const integerAttrs = ["interval"];
    const allAttrs = [
      "md5",
      "url",
      "tk-name",
      "detectors",
      ...booleanAttrs,
      ...integerAttrs,
    ];

    const config = {};

    const toCamelCase = (str) => {
      if (str.indexOf("-") === -1) return str;
      let capitalizeNext = false;
      return str
        .split("")
        .map((char) => {
          if (char === "-") {
            capitalizeNext = true;
            return "";
          }
          if (capitalizeNext) {
            capitalizeNext = false;
            return char.toUpperCase();
          }
          return char;
        })
        .join("");
    };

    allAttrs.forEach((attrName) => {
      let attrValue = scriptEl.getAttribute(attrName);
      if (attrValue !== null) {
        if (integerAttrs.indexOf(attrName) !== -1) {
          attrValue = parseInt(attrValue);
        } else if (booleanAttrs.indexOf(attrName) !== -1) {
          attrValue = attrValue !== "false";
        } else if (attrName === "detector" && attrValue !== "all") {
          attrValue = attrValue.split(" ");
        }
        config[toCamelCase(attrName)] = attrValue;
      }
    });

    return config;
  }

  const autoInitConfig = parseAutoInitScriptAttributes();
  if (autoInitConfig) {
    DisableDevtool(autoInitConfig);
  }

  return DisableDevtool;
});