// Copyright 2018 The Go Authors. All rights reserved.
// Use of this source code is governed by a BSD-style
// license that can be found in the LICENSE file.
// (WASM loader glue; the runtime class is exposed as WasmRuntime.)

"use strict";

(() => {
        const enosys = () => {
                const err = new Error("not implemented");
                err.code = "ENOSYS";
                return err;
        };

        if (!globalThis.fs) {
                let outputBuf = "";
                globalThis.fs = {
                        constants: { O_WRONLY: -1, O_RDWR: -1, O_CREAT: -1, O_TRUNC: -1, O_APPEND: -1, O_EXCL: -1 }, // unused
                        writeSync(fd, buf) {
                                outputBuf += decoder.decode(buf);
                                const nl = outputBuf.lastIndexOf("\n");
                                if (nl != -1) {
                                        console.log(outputBuf.substring(0, nl));
                                        outputBuf = outputBuf.substring(nl + 1);
                                }
                                return buf.length;
                        },
                        write(fd, buf, offset, length, position, callback) {
                                if (offset !== 0 || length !== buf.length || position !== null) {
                                        callback(enosys());
                                        return;
                                }
                                const n = this.writeSync(fd, buf);
                                callback(null, n);
                        },
                        chmod(path, mode, callback) { callback(enosys()); },
                        chown(path, uid, gid, callback) { callback(enosys()); },
                        close(fd, callback) { callback(enosys()); },
                        fchmod(fd, mode, callback) { callback(enosys()); },
                        fchown(fd, uid, gid, callback) { callback(enosys()); },
                        fstat(fd, callback) { callback(enosys()); },
                        fsync(fd, callback) { callback(null); },
                        ftruncate(fd, length, callback) { callback(enosys()); },
                        lchown(path, uid, gid, callback) { callback(enosys()); },
                        link(path, link, callback) { callback(enosys()); },
                        lstat(path, callback) { callback(enosys()); },
                        mkdir(path, perm, callback) { callback(enosys()); },
                        open(path, flags, mode, callback) { callback(enosys()); },
                        read(fd, buffer, offset, length, position, callback) { callback(enosys()); },
                        readdir(path, callback) { callback(enosys()); },
                        readlink(path, callback) { callback(enosys()); },
                        rename(from, to, callback) { callback(enosys()); },
                        rmdir(path, callback) { callback(enosys()); },
                        stat(path, callback) { callback(enosys()); },
                        symlink(path, link, callback) { callback(enosys()); },
                        truncate(path, length, callback) { callback(enosys()); },
                        unlink(path, callback) { callback(enosys()); },
                        utimes(path, atime, mtime, callback) { callback(enosys()); },
                };
        }

        if (!globalThis.process) {
                globalThis.process = {
                        getuid() { return -1; },
                        getgid() { return -1; },
                        geteuid() { return -1; },
                        getegid() { return -1; },
                        getgroups() { throw enosys(); },
                        pid: -1,
                        ppid: -1,
                        umask() { throw enosys(); },
                        cwd() { throw enosys(); },
                        chdir() { throw enosys(); },
                }
        }

        if (!globalThis.crypto) {
                throw new Error("globalThis.crypto is not available, polyfill required (crypto.getRandomValues only)");
        }

        if (!globalThis.performance) {
                throw new Error("globalThis.performance is not available, polyfill required (performance.now only)");
        }

        if (!globalThis.TextEncoder) {
                throw new Error("globalThis.TextEncoder is not available, polyfill required");
        }

        if (!globalThis.TextDecoder) {
                throw new Error("globalThis.TextDecoder is not available, polyfill required");
        }

        const encoder = new TextEncoder("utf-8");
        const decoder = new TextDecoder("utf-8");

        // 用运行时作用域标记浏览器帧泵；页面自身的 React/rAF 不属于游戏实例，不能一起取消。
        let activeRuntime = null;
        const runtimeOwner = Symbol("wasm-runtime-owner");
        const nativeFrame = globalThis.requestAnimationFrame?.bind(globalThis);
        const nativeCancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis);
        if (nativeFrame) globalThis.requestAnimationFrame = (callback) => {
                const owner = callback[runtimeOwner] || activeRuntime;
                if (!owner) return nativeFrame(callback);
                if (owner.exited || owner._disposed) return 0;
                const id = nativeFrame((time) => {
                        owner._frames.delete(id);
                        if (!owner.exited && !owner._disposed) owner._withRuntime(() => callback(time));
                });
                owner._frames.add(id);
                return id;
        };

        globalThis.WasmRuntime = class {
                constructor() {
                        this.argv = ["js"];
                        this.env = {};
                        this.exit = (code) => {
                                if (code !== 0) {
                                        console.warn("exit code:", code);
                                }
                        };
                        this._exitPromise = new Promise((resolve) => {
                                this._resolveExitPromise = resolve;
                        });
                        this._pendingEvent = null;
                        this._scheduledTimeouts = new Map();
                        this._nextCallbackTimeoutID = 1;
                        this._frames = new Set();
                        this._frameFactories = new WeakSet();
                        this._audioContexts = new Set();
                        this._audioNodes = new Set();
                        this._listeners = [];
                        this._disposed = false;

                        const setInt64 = (addr, v) => {
                                this.mem.setUint32(addr + 0, v, true);
                                this.mem.setUint32(addr + 4, Math.floor(v / 4294967296), true);
                        }

                        const setInt32 = (addr, v) => {
                                this.mem.setUint32(addr + 0, v, true);
                        }

                        const getInt64 = (addr) => {
                                const low = this.mem.getUint32(addr + 0, true);
                                const high = this.mem.getInt32(addr + 4, true);
                                return low + high * 4294967296;
                        }

                        const loadValue = (addr) => {
                                const f = this.mem.getFloat64(addr, true);
                                if (f === 0) {
                                        return undefined;
                                }
                                if (!isNaN(f)) {
                                        return f;
                                }

                                const id = this.mem.getUint32(addr, true);
                                return this._values[id];
                        }

                        const storeValue = (addr, v) => {
                                const nanHead = 0x7FF80000;

                                if (typeof v === "number" && v !== 0) {
                                        if (isNaN(v)) {
                                                this.mem.setUint32(addr + 4, nanHead, true);
                                                this.mem.setUint32(addr, 0, true);
                                                return;
                                        }
                                        this.mem.setFloat64(addr, v, true);
                                        return;
                                }

                                if (v === undefined) {
                                        this.mem.setFloat64(addr, 0, true);
                                        return;
                                }

                                let id = this._ids.get(v);
                                if (id === undefined) {
                                        id = this._idPool.pop();
                                        if (id === undefined) {
                                                id = this._values.length;
                                        }
                                        this._values[id] = v;
                                        this._goRefCounts[id] = 0;
                                        this._ids.set(v, id);
                                }
                                this._goRefCounts[id]++;
                                let typeFlag = 0;
                                switch (typeof v) {
                                        case "object":
                                                if (v !== null) {
                                                        typeFlag = 1;
                                                }
                                                break;
                                        case "string":
                                                typeFlag = 2;
                                                break;
                                        case "symbol":
                                                typeFlag = 3;
                                                break;
                                        case "function":
                                                typeFlag = 4;
                                                break;
                                }
                                this.mem.setUint32(addr + 4, nanHead | typeFlag, true);
                                this.mem.setUint32(addr, id, true);
                        }

                        const loadSlice = (addr) => {
                                const array = getInt64(addr + 0);
                                const len = getInt64(addr + 8);
                                return new Uint8Array(this._inst.exports.mem.buffer, array, len);
                        }

                        const loadSliceOfValues = (addr) => {
                                const array = getInt64(addr + 0);
                                const len = getInt64(addr + 8);
                                const a = new Array(len);
                                for (let i = 0; i < len; i++) {
                                        a[i] = loadValue(array + i * 8);
                                }
                                return a;
                        }

                        const loadString = (addr) => {
                                const saddr = getInt64(addr + 0);
                                const len = getInt64(addr + 8);
                                return decoder.decode(new DataView(this._inst.exports.mem.buffer, saddr, len));
                        }

                        const timeOrigin = Date.now() - performance.now();
                        this.importObject = {
                                _gotest: {
                                        add: (a, b) => a + b,
                                },
                                gojs: {
                                        // The runtime's SP does not change while engine code is running. Some operations (e.g. calls, getters and setters)
                                        // may synchronously trigger a runtime event handler. This makes engine code get executed in the middle of the imported
                                        // function. A goroutine can switch to a new stack if the current stack is too small (see morestack function).
                                        // This changes the SP, thus we have to update the SP used by the imported function.

                                        // func wasmExit(code int32)
                                        "runtime.wasmExit": (sp) => {
                                                sp >>>= 0;
                                                const code = this.mem.getInt32(sp + 8, true);
                                                this.exited = true;
                                                this.dispose();
                                                delete this._inst;
                                                delete this._values;
                                                delete this._goRefCounts;
                                                delete this._ids;
                                                delete this._idPool;
                                                this.exit(code);
                                        },

                                        // func wasmWrite(fd uintptr, p unsafe.Pointer, n int32)
                                        "runtime.wasmWrite": (sp) => {
                                                sp >>>= 0;
                                                const fd = getInt64(sp + 8);
                                                const p = getInt64(sp + 16);
                                                const n = this.mem.getInt32(sp + 24, true);
                                                fs.writeSync(fd, new Uint8Array(this._inst.exports.mem.buffer, p, n));
                                        },

                                        // func resetMemoryDataView()
                                        "runtime.resetMemoryDataView": (sp) => {
                                                sp >>>= 0;
                                                this.mem = new DataView(this._inst.exports.mem.buffer);
                                        },

                                        // func nanotime1() int64
                                        "runtime.nanotime1": (sp) => {
                                                sp >>>= 0;
                                                setInt64(sp + 8, (timeOrigin + performance.now()) * 1000000);
                                        },

                                        // func walltime() (sec int64, nsec int32)
                                        "runtime.walltime": (sp) => {
                                                sp >>>= 0;
                                                const msec = (new Date).getTime();
                                                setInt64(sp + 8, msec / 1000);
                                                this.mem.setInt32(sp + 16, (msec % 1000) * 1000000, true);
                                        },

                                        // func scheduleTimeoutEvent(delay int64) int32
                                        "runtime.scheduleTimeoutEvent": (sp) => {
                                                sp >>>= 0;
                                                const id = this._nextCallbackTimeoutID;
                                                this._nextCallbackTimeoutID++;
                                                this._scheduledTimeouts.set(id, setTimeout(
                                                        () => {
                                                                this._resume();
                                                                while (this._scheduledTimeouts.has(id)) {
                                                                        // for some reason the runtime failed to register the timeout event, log and try again
                                                                        // (temporary workaround for https://github.com/golang/go/issues/28975)
                                                                        console.warn("scheduleTimeoutEvent: missed timeout event");
                                                                        this._resume();
                                                                }
                                                        },
                                                        getInt64(sp + 8),
                                                ));
                                                this.mem.setInt32(sp + 16, id, true);
                                        },

                                        // func clearTimeoutEvent(id int32)
                                        "runtime.clearTimeoutEvent": (sp) => {
                                                sp >>>= 0;
                                                const id = this.mem.getInt32(sp + 8, true);
                                                clearTimeout(this._scheduledTimeouts.get(id));
                                                this._scheduledTimeouts.delete(id);
                                        },

                                        // func getRandomData(r []byte)
                                        "runtime.getRandomData": (sp) => {
                                                sp >>>= 0;
                                                crypto.getRandomValues(loadSlice(sp + 8));
                                        },

                                        // func finalizeRef(v ref)
                                        "syscall/js.finalizeRef": (sp) => {
                                                sp >>>= 0;
                                                const id = this.mem.getUint32(sp + 8, true);
                                                this._goRefCounts[id]--;
                                                if (this._goRefCounts[id] === 0) {
                                                        const v = this._values[id];
                                                        this._values[id] = null;
                                                        this._ids.delete(v);
                                                        this._idPool.push(id);
                                                }
                                        },

                                        // func stringVal(value string) ref
                                        "syscall/js.stringVal": (sp) => {
                                                sp >>>= 0;
                                                storeValue(sp + 24, loadString(sp + 8));
                                        },

                                        // func valueGet(v ref, p string) ref
                                        "syscall/js.valueGet": (sp) => {
                                                sp >>>= 0;
                                                const result = Reflect.get(loadValue(sp + 8), loadString(sp + 16));
                                                sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                storeValue(sp + 32, result);
                                        },

                                        // func valueSet(v ref, p string, x ref)
                                        "syscall/js.valueSet": (sp) => {
                                                sp >>>= 0;
                                                Reflect.set(loadValue(sp + 8), loadString(sp + 16), loadValue(sp + 32));
                                        },

                                        // func valueDelete(v ref, p string)
                                        "syscall/js.valueDelete": (sp) => {
                                                sp >>>= 0;
                                                Reflect.deleteProperty(loadValue(sp + 8), loadString(sp + 16));
                                        },

                                        // func valueIndex(v ref, i int) ref
                                        "syscall/js.valueIndex": (sp) => {
                                                sp >>>= 0;
                                                storeValue(sp + 24, Reflect.get(loadValue(sp + 8), getInt64(sp + 16)));
                                        },

                                        // valueSetIndex(v ref, i int, x ref)
                                        "syscall/js.valueSetIndex": (sp) => {
                                                sp >>>= 0;
                                                Reflect.set(loadValue(sp + 8), getInt64(sp + 16), loadValue(sp + 24));
                                        },

                                        // func valueCall(v ref, m string, args []ref) (ref, bool)
                                        "syscall/js.valueCall": (sp) => {
                                                sp >>>= 0;
                                                try {
                                                        const v = loadValue(sp + 8);
                                                        const method = loadString(sp + 16);
                                                        const m = Reflect.get(v, method);
                                                        const args = loadSliceOfValues(sp + 32);
                                                        const result = Reflect.apply(m, v, args);
                                                        // 绘制热路径通常返回 undefined；只让资源创建/监听注册进入归属记录。
                                                        if (method === "addEventListener" || (result && typeof result.disconnect === "function")) {
                                                                this._trackCall(v, method, args, result);
                                                        }
                                                        sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                        storeValue(sp + 56, result);
                                                        this.mem.setUint8(sp + 64, 1);
                                                } catch (err) {
                                                        sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                        storeValue(sp + 56, err);
                                                        this.mem.setUint8(sp + 64, 0);
                                                }
                                        },

                                        // func valueInvoke(v ref, args []ref) (ref, bool)
                                        "syscall/js.valueInvoke": (sp) => {
                                                sp >>>= 0;
                                                try {
                                                        const v = loadValue(sp + 8);
                                                        const args = loadSliceOfValues(sp + 16);
                                                        const result = this._frameFactories.has(v)
                                                                ? this._withRuntime(() => Reflect.apply(v, undefined, args))
                                                                : Reflect.apply(v, undefined, args);
                                                        sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                        storeValue(sp + 40, result);
                                                        this.mem.setUint8(sp + 48, 1);
                                                } catch (err) {
                                                        sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                        storeValue(sp + 40, err);
                                                        this.mem.setUint8(sp + 48, 0);
                                                }
                                        },

                                        // func valueNew(v ref, args []ref) (ref, bool)
                                        "syscall/js.valueNew": (sp) => {
                                                sp >>>= 0;
                                                try {
                                                        const v = loadValue(sp + 8);
                                                        const args = loadSliceOfValues(sp + 16);
                                                        const result = Reflect.construct(v, args);
                                                        this._trackNew(v, result);
                                                        sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                        storeValue(sp + 40, result);
                                                        this.mem.setUint8(sp + 48, 1);
                                                } catch (err) {
                                                        sp = this._inst.exports.getsp() >>> 0; // see comment above
                                                        storeValue(sp + 40, err);
                                                        this.mem.setUint8(sp + 48, 0);
                                                }
                                        },

                                        // func valueLength(v ref) int
                                        "syscall/js.valueLength": (sp) => {
                                                sp >>>= 0;
                                                setInt64(sp + 16, parseInt(loadValue(sp + 8).length));
                                        },

                                        // valuePrepareString(v ref) (ref, int)
                                        "syscall/js.valuePrepareString": (sp) => {
                                                sp >>>= 0;
                                                const str = encoder.encode(String(loadValue(sp + 8)));
                                                storeValue(sp + 16, str);
                                                setInt64(sp + 24, str.length);
                                        },

                                        // valueLoadString(v ref, b []byte)
                                        "syscall/js.valueLoadString": (sp) => {
                                                sp >>>= 0;
                                                const str = loadValue(sp + 8);
                                                loadSlice(sp + 16).set(str);
                                        },

                                        // func valueInstanceOf(v ref, t ref) bool
                                        "syscall/js.valueInstanceOf": (sp) => {
                                                sp >>>= 0;
                                                this.mem.setUint8(sp + 24, (loadValue(sp + 8) instanceof loadValue(sp + 16)) ? 1 : 0);
                                        },

                                        // func copyBytesToGo(dst []byte, src ref) (int, bool)
                                        "syscall/js.copyBytesToGo": (sp) => {
                                                sp >>>= 0;
                                                const dst = loadSlice(sp + 8);
                                                const src = loadValue(sp + 32);
                                                if (!(src instanceof Uint8Array || src instanceof Uint8ClampedArray)) {
                                                        this.mem.setUint8(sp + 48, 0);
                                                        return;
                                                }
                                                const toCopy = src.subarray(0, dst.length);
                                                dst.set(toCopy);
                                                setInt64(sp + 40, toCopy.length);
                                                this.mem.setUint8(sp + 48, 1);
                                        },

                                        // func copyBytesToJS(dst ref, src []byte) (int, bool)
                                        "syscall/js.copyBytesToJS": (sp) => {
                                                sp >>>= 0;
                                                const dst = loadValue(sp + 8);
                                                const src = loadSlice(sp + 16);
                                                if (!(dst instanceof Uint8Array || dst instanceof Uint8ClampedArray)) {
                                                        this.mem.setUint8(sp + 48, 0);
                                                        return;
                                                }
                                                const toCopy = src.subarray(0, dst.length);
                                                dst.set(toCopy);
                                                setInt64(sp + 40, toCopy.length);
                                                this.mem.setUint8(sp + 48, 1);
                                        },

                                        "debug": (value) => {
                                                console.log(value);
                                        },
                                }
                        };
                }

                async run(instance) {
                        if (!(instance instanceof WebAssembly.Instance)) {
                                throw new Error("WasmRuntime.run: WebAssembly.Instance expected");
                        }
                        this._inst = instance;
                        this.mem = new DataView(this._inst.exports.mem.buffer);
                        this._values = [ // JS values that the runtime currently has references to, indexed by reference id
                                NaN,
                                0,
                                null,
                                true,
                                false,
                                globalThis,
                                this,
                        ];
                        this._goRefCounts = new Array(this._values.length).fill(Infinity); // number of references the runtime has to a JS value, indexed by reference id
                        this._ids = new Map([ // mapping from JS values to reference ids
                                [0, 1],
                                [null, 2],
                                [true, 3],
                                [false, 4],
                                [globalThis, 5],
                                [this, 6],
                        ]);
                        this._idPool = [];   // unused ids that have been garbage collected
                        this.exited = false; // whether the engine program has exited

                        // Pass command line arguments and environment variables to WebAssembly by writing them to the linear memory.
                        let offset = 4096;

                        const strPtr = (str) => {
                                const ptr = offset;
                                const bytes = encoder.encode(str + "\0");
                                new Uint8Array(this.mem.buffer, offset, bytes.length).set(bytes);
                                offset += bytes.length;
                                if (offset % 8 !== 0) {
                                        offset += 8 - (offset % 8);
                                }
                                return ptr;
                        };

                        const argc = this.argv.length;

                        const argvPtrs = [];
                        this.argv.forEach((arg) => {
                                argvPtrs.push(strPtr(arg));
                        });
                        argvPtrs.push(0);

                        const keys = Object.keys(this.env).sort();
                        keys.forEach((key) => {
                                argvPtrs.push(strPtr(`${key}=${this.env[key]}`));
                        });
                        argvPtrs.push(0);

                        const argv = offset;
                        argvPtrs.forEach((ptr) => {
                                this.mem.setUint32(offset, ptr, true);
                                this.mem.setUint32(offset + 4, 0, true);
                                offset += 8;
                        });

                        // The linker guarantees global data starts from at least wasmMinDataAddr.
                        // Keep in sync with cmd/link/internal/ld/data.go:wasmMinDataAddr.
                        const wasmMinDataAddr = 4096 + 8192;
                        if (offset >= wasmMinDataAddr) {
                                throw new Error("total length of command line and environment variables exceeds limit");
                        }

                        this._enterGo(() => this._inst.exports.run(argc, argv));
                        if (this.exited) {
                                this._resolveExitPromise();
                        }
                        await this._exitPromise;
                }

                _withRuntime(callback) {
                        const previous = activeRuntime;
                        activeRuntime = this;
                        try { return callback(); } finally { activeRuntime = previous; }
                }

                _enterGo(callback) {
                        // 引擎回调里的网页日志/React 调度不属于帧泵，避免把嵌套的 UI rAF 一并取消。
                        const previous = activeRuntime;
                        activeRuntime = null;
                        try { return callback(); } finally { activeRuntime = previous; }
                }

                _trackNew(ctor, value) {
                        // 编译版也会用 Function 创建 JS 帧泵；只跟踪这类工厂的后续 rAF 链。
                        if (ctor === globalThis.Function && String(value).includes("requestAnimationFrame")) {
                                this._frameFactories.add(value);
                        }
                        if (ctor === globalThis.AudioContext || ctor === globalThis.webkitAudioContext) {
                                this._audioContexts.add(value);
                        }
                }

                _trackCall(target, method, args, result) {
                        // 这里只记录 Go 通过 syscall/js 注册的资源，不接管网页按钮或其他实例的监听。
                        if (method === "addEventListener" && typeof args[1] === "function") {
                                this._listeners.push(() => target.removeEventListener(args[0], args[1], args[2]));
                        }
                        if (method.startsWith("create") && result && typeof result.disconnect === "function" &&
                                this._audioContexts.has(result.context)) this._audioNodes.add(result);
                }

                dispose() {
                        if (this._disposed) return;
                        this._disposed = true;
                        this.disposedResources = {frames:this._frames.size, audioContexts:this._audioContexts.size,
                                audioNodes:this._audioNodes.size, listeners:this._listeners.length,
                                timers:this._scheduledTimeouts.size};
                        // 先撤销所有可再次进入 Go 的回调，再释放音频图；重赛的新实例不会被旧实例清理。
                        for (const id of this._frames) nativeCancelFrame?.(id);
                        this._frames.clear();
                        for (const id of this._scheduledTimeouts.values()) clearTimeout(id);
                        this._scheduledTimeouts.clear();
                        for (const remove of this._listeners) { try { remove(); } catch {} }
                        this._listeners.length = 0;
                        for (const node of this._audioNodes) {
                                try { node.onaudioprocess = null; node.disconnect(); } catch {}
                        }
                        this._audioNodes.clear();
                        for (const context of this._audioContexts) {
                                try { Promise.resolve(context.close()).catch(() => {}); } catch {}
                        }
                        this._audioContexts.clear();
                        console.debug("[runtime] resources released", this.disposedResources);
                }

                _resume() {
                        if (this.exited) {
                                throw new Error("runtime program has already exited");
                        }
                        this._enterGo(() => this._inst.exports.resume());
                        if (this.exited) {
                                this._resolveExitPromise();
                        }
                }

                _makeFuncWrapper(id) {
                        const go = this;
                        const wrapper = function () {
                                // 已经投递到事件队列的最后一次回调可能晚于资源释放，不能再进入已退出的 Go。
                                if (go.exited || go._disposed) return;
                                const event = { id: id, this: this, args: arguments };
                                go._pendingEvent = event;
                                go._resume();
                                return event.result;
                        };
                        Object.defineProperty(wrapper, runtimeOwner, {value:go});
                        return wrapper;
                }
        }
})();
