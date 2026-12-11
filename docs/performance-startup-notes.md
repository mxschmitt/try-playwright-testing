# Wasm compilation, SIMD and preboot reuse

This is a read-only source audit on December 11, 2026. It changes no runtime
setting and collects no new browser, compilation, snapshot or profiling
measurement. Existing measurements below retain their original scope.

## Distinguish the three compilation layers

The outer browser compiles the Linux/emulator WebAssembly kernel. Inside that
kernel, Unkernel translates hot ARM64 guest code into additional WebAssembly
modules. Inside guest Node, Node's V8 initializes and compiles Playwright's
JavaScript. Sharing the first compiled module does not automatically eliminate
either of the latter costs.

The audited package is `unkernel@0.3.0-261211-8c60aa6`, with npm provenance
bound to source commit `8c60aa603a3e57e385b2abc7217702faf9a6cf81`.
The staged primary-source identities are:

| Package file | Bytes | SHA-256 |
| --- | ---: | --- |
| `dist/web.mjs` | 518,984 | `ccdec27a04d1ad6439ed2aafce2cef2943b85384b41242b6c2c3cb739185fc90` |
| `dist/_chunks/core.mjs` | 1,108,248 | `89964df580cfd84757be69612c7d9d0d8b7f78fd8bafb1aaad91722821071c92` |
| `dist/_chunks/index.d.mts` | 454,354 | `deacadc6494423e46244d2530c1ea6f240c6d9cd10e6d0228f90e089e788228e` |
| `dist/unkernel.wasm` | 13,346,400 | `462be42ae29e3b0797dbb49fd55bf1a092d8b7f31c4dcd781c42038edd52d61b` |

## What the staged SDK already does

`loadKernelModule` (`core.mjs:18955`) returns a supplied
`WebAssembly.Module` unchanged. For URL inputs without SMP it can use
`WebAssembly.compileStreaming`; with four CPUs, it buffers the kernel,
derives the bundle's SMP variant and calls `WebAssembly.compile`.
The engine owns its baseline/optimizing compilation and native-code caching.
The SDK does not force a global host-browser tiering policy in these calls.

`createKernelInWorker` (`core.mjs:30414`) defaults
`compileInWorker` to false: it starts the Worker, compiles asynchronously on
the owner side and posts the compiled module. The detailed `WorkerOption`
documentation agrees. The short top-level `web.d.mts` prose saying that worker
mode always loads and compiles in the worker is less precise than this
implementation. Separate CPU workers instantiate the supplied module against
shared guest memory; they do not each need an independently downloaded kernel.

`JitHost` (`core.mjs:14676`) already enables ARM64-to-Wasm JIT by default.
It probes fixed-width SIMD, fused relaxed-SIMD multiply-add, tail calls and
wide multiply, and advertises the supported capabilities to the emulator.
Chaining is enabled when the selected tail-call capability permits it.
These are existing mechanisms, not optimizations newly added by this project.

Generated guest-code blocks are compiled synchronously with
`new WebAssembly.Module` and instantiated against guest memory and the
function table. Installation has a conditional zero-work warm-call path.
The host also measures compilation cost and feeds back an adaptive cost class.
Eagerly compiling every possible guest block is not a documented application
setting, and can pay compilation costs for code a task never reuses.

The retained `07f198b` emulator investigation measured approximately 24×
benefit from existing SIMD on a deliberately vector-heavy synthetic guest.
Its eager-compilation setting made the short scalar/memory guests roughly
2.7–3.4× slower. Neither result demonstrates a Playwright startup improvement
on the currently staged SDK.

The retained V8-tier diagnostic observed both Liftoff and TurboFan compilation
with checked outputs and generated-module dumps. It did not identify which
tier executed a costly application interval or establish a speedup.
Its queried Node 24.15.0/V8 defaults are not measurements of the current
outer Chrome 159 defaults. Do not infer a tiering bottleneck or enable
browser-wide compiler flags from that evidence.

## Supported ways to reuse preparation

**Keep Linux alive.** The playground already prepares Linux when local mode
opens and retains the running Worker between successful Runs. This keeps its
memory and live emulator state. Each Run still starts a fresh Node process,
and the default example launches and closes Chromium.

**Share one compiled kernel module.** The SDK explicitly supports this:

```js
const compiled = sdk.loadKernelModule(sdk.bundledKernelUrl, { smp: true });
// Reuse this same promise/module for later four-CPU Linux instances.
const vm = await sdk.createKernel({
  worker: true,
  kernel: await compiled,
  cpus: 4,
  memoryMiB: 2048,
  distro: { kind: 'http', url: imageURL, readOnly: true },
});
```

SMP selection must happen before compilation: a supplied Module is not patched
again. Cache identity must distinguish kernel build and CPU/module family.
Failures and cancelled preparation need explicit handling.

The earlier exact-source compiled-kernel diagnostic already booted two fresh
four-CPU Linux instances from one verified module, with distinct boot IDs and
one complete kernel GET. It established capability, not a speed improvement:
the browser may already reuse native compilation internally. Zero per-instance
SDK compile counters mean a Module was supplied, not that a large expense was
avoided. This is same-page module reuse; portable serialized browser-native
compiled code is not supplied by the SDK.

**Save and restore a booted guest.** Current types expose `snapshot()`,
`restore`, `encodeSnapshot`, `decodeSnapshot` and `transferRestore`.
The restored kernel build, CPU count, memory type, devices and disk identity/
write generation must match. The current SDK supports host filesystem mounts
across worker restores when matching providers/paths/options are supplied;
the old SDK's blanket mounted-`/work` rejection is not a current limitation.
Ordinary pipe/exec/vsock sessions and TCP connections reset. Detachable PTY
sessions have a separately documented survival/reattachment contract.

A machine snapshot contains guest memory and device/disk metadata. It does
not serialize the outer Worker's JavaScript objects or generated
`WebAssembly.Module`/JIT instances. Default snapshots that stop or commit also
drop clean file caches; saving a prewarmed filesystem cache needs an explicit,
separately evaluated policy. Decoding allocates the guest's logical memory
again, and snapshot/image download, decoding and restoration are part of
first-use cost.

The older unmounted boot-snapshot diagnostic passed after a completed Node
probe: its 2 GiB guest encoded to 156,313,735 sparse bytes and a
46,663,324-byte gzip artifact. A fresh Node command recovered the same boot ID
and `/tmp` witness; Node PIDs changed from 124 to 136, and both kernels stopped
successfully. It restored no running Node/browser process and no host JIT
objects. Its recorded original creation/readiness was 1.456 seconds, versus
1.661 seconds for decode/restore creation plus 6.523 seconds importing the
saved artifact. Those unequal phases under recorded concurrent load are not
a matched performance comparison.

## Separate Node startup snapshots

Serializing initialized Playwright inside Node is another mechanism. The
retained native Node 20.19.2 diagnostic failed while snapshot construction
loaded `node:http`; its HTTP-only reproduction needed neither Playwright nor
Unkernel. A supported-builtins control and deferred-HTTP restore succeeded.
The corresponding native Node 24.15.0 HTTP snapshot trapped on an
unserialized native handle. Those are measured, explicitly limited native
compatibility diagnostics, not a reproduced defect of the current ARM64
Debian guest or a newly qualified startup optimization.

Deferring an unsupported import until restore still pays that import's cost.
A useful Playwright snapshot would require a new separation of serializable
immutable data from fresh runtime resources and its own complete validation.

## Retained research references

The following reports in `mxschmitt/cdp-lab` distinguish the source, proposals
and measured results used here:

- `results/unkernel-kwemu-engine-tuning.md`
- `results/unkernel-v8-tier-development.md`
- `results/unkernel-upstream-compatibility-performance.md`, boot snapshot and
  compiled-kernel follow-ups
- `results/unkernel-node-startup-snapshot.md`

Their observations do not establish a new speedup for this Pages deployment.
Current performance rows and any later product change need their own source
identity, matched costs and guest correctness/cleanup evidence.
