# Guest memory and outer browser RSS

Source audit on December 11, 2026, with no new execution or memory
measurement. The audited package is `unkernel@0.3.0-261211-8c60aa6`,
source commit `8c60aa603a3e57e385b2abc7217702faf9a6cf81`. Its staged
`dist/_chunks/core.mjs` SHA-256 is
`89964df580cfd84757be69612c7d9d0d8b7f78fd8bafb1aaad91722821071c92`.
Source files below were read from that exact commit through retained Git
objects, without changing the older source checkout.

`memoryMiB` controls the kernel's fixed WebAssembly linear-memory capacity.
It is not a memory budget for the whole outer browser. A fourfold reduction
in this setting therefore does not imply fourfold lower outer RSS.

## What the two retained rows show

| Row | Requested and allocated guest MiB | Peak sampled-tree RSS bytes | First / repeat Run seconds |
| --- | ---: | ---: | ---: |
| `image-cohort-sdk-latest-1` | 2,048 / 2,048 | 2,531,401,728 | 20.332 / 17.717 |
| `transport-cohort-memory-512-1` | 512 / 512 | 2,464,485,376 | 20.467 / 18.503 |

Both SDK `session_kernel_progress` events with `stage:"memory"` report the
requested `mib`, `requestedMiB`, `failures:[]` and `memory64:false`. This is
stronger evidence than the application's boot-start request alone: the
512 MiB row really allocated that capacity without fallback.

The RSS difference is 66,916,352 bytes, or 63.82 MiB (2.64%). These are single
screening rows from different comparison sequences, not a repeated causal
estimate of the effect of reducing guest RAM. The sampled process-tree RSS
sum can miss processes and counts shared resident pages in each sampled
process that maps them. It is not PSS, USS, guest usage or a leak test.
Subtracting guest capacity from this sum cannot recover host JIT usage.

## Capacity, initialization and residency

At `js/core/kernel.ts:1338–1361`, `Kernel.newMemory` constructs a
`WebAssembly.Memory` with `initial` equal to `maximum`; `allocateMemory`
rounds the requested bytes to 64 KiB pages. Thus 512 MiB requests 8,192
pages; 2,048 MiB requests 32,768 pages. Smaller fallback sizes are tried
only if construction fails. The SDK has no separate unconditional
JavaScript loop that writes across the whole newly allocated guest RAM.
Fixed initial/maximum capacity is not a measurement of browser virtual
mapping size or physically resident bytes.

The exact source's `js/web/memory.ts:20–30` explicitly describes untouched
guest memory as costing no host memory. Its automatic web default selects
96, 256, 512 or 2,048 MiB from device class; an explicit `memoryMiB` overrides
that choice. This is a source-reported demand-residency expectation, not
proof that a particular Linux boot or workload touches no free pages.

The architecture patch
`kernel/patches/linux/wasm-add-the-Wasm-WebAssembly-architecture.patch`
sets `memory_end` from Wasm `memory.size × 65,536` at lines 5626–5630.
`setup_arch` registers that span with `memblock` and reserves kernel/initrd
areas at lines 8611–8649. Linux sees a physical RAM span containing its
kernel and allocations, rather than that many bytes available solely to
Chromium.

With SMP, CPUs import the same `WebAssembly.Memory`
(`js/core/kernel.ts:705–715`). Shared kernel data segments initialize once,
guarded by `__wasm_init_memory_flag` (architecture patch lines 8623–8633);
starting four CPUs does not create four complete guest RAM buffers.
Other initialization does touch memory: emulator state is 9 MiB per CPU
(`src/emu/kwemu.zig:26`), and extra CPUs allocate that state from guest
`memblock` (architecture patch lines 9125–9137). Page metadata, kernel
allocations, guest executable/data pages and guest caches can also consume
the span. The audit did not instrument their resident-page contribution or
audit all generic Linux allocator initialization paths.

## Allocations outside the guest span

The outer browser also holds its normal processes, frontend/editor JS,
compiled kernel Wasm code and metadata, worker machinery, image cache and
compiled emulator blocks. Reducing Linux capacity does not proportionally
reduce these allocations.

The exact `HttpBase` implementation caches fetched chunks as host
`Uint8Array` objects in a `Map` (`js/core/block.ts:1256` onward;
`#put` at lines 1582–1589). Its default chunk size is 256 KiB. This cache
exists outside guest linear memory even when `cacheTurns:false`; that
option concerns HTTP cache-turn behavior, not removal of the chunk map.
Cached compressed image bytes and decompressed guest pages are separate
copies with different accounting.

Emulator JIT blocks import the existing guest memory, but each compile
creates a host `WebAssembly.Module` and `WebAssembly.Instance`
(`js/core/jit.ts:470–472`). Each secondary CPU has its own JIT host/modules
and function table (`js/core/cpu.ts:322–328`). The guest-owned slot pool is
1,024 per CPU and its emit buffer is 32 KiB (`src/emu/jitcore.zig:74–77`);
these constants are not a cap on total outer browser memory. Native code,
engine metadata, compilation work and not-yet-collected modules are
outside the guest RAM budget.

The JIT implementation explicitly distinguishes dropping a table reference
from actual garbage collection. It tracks released modules with
`FinalizationRegistry`; defaults prompt collection at 256 uncollected
released modules and refuse new compiles at 2,048. Collection prompts
allocate an initially 64 MiB `ArrayBuffer`, doubling after 250 ms without
observed collection, up to 4 GiB. On Chrome, the code immediately detaches
the buffer with `transfer(0)` where supported. It never deliberately writes
the prompt buffer; source comments describe brief address-space pressure.
These prompts must not be counted as that much persistent resident memory,
or blamed for the observed RSS peak without counters. See
`js/core/jit.ts:42–77`, `303–315` and `559–579`.

## Implication

The retained workload can pass with a 512 MiB guest, but the available RSS
screen does not establish a substantial outer-memory saving or a safe
default for larger programs. Similar resident working sets, unchanged
outside allocations, page-cache policy, JIT collection and RSS accounting
are plausible reasons for a small difference; this audit does not assign
measured shares to them.

A later attribution run should separately retain actual allocated
`memoryMiB`, guest memory/page-cache information, per-CPU JIT live/retained/
collected/nudge counters, cached image-chunk bytes, and outer PSS/USS or
mapping categories. The current SDK exposes JIT counters through its
instance statistics (`jit` / `jitCpus` in the declarations); no new sampling
or instrumentation was added during this audit.

Retained result SHA-256:

- 2,048 MiB: `2fba47366b131c2cd8f9e1144b23dd0c0dddd8910c308dc586598ba03c7fe851`.
- 512 MiB: `e845b4cf3fa2331b5935e920c338dac6af88220407ce80aa52d236a4e20d38f9`.
