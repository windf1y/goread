/**
 * Runtime polyfills for older Android WebViews (e.g. Chromium 70-74 on Android 10 /
 * Huawei WebView 10.0.0.311). Vite lowers JS syntax to chrome70/es2019, but does
 * not polyfill newer built-in methods called by dependencies such as pdfjs-dist.
 *
 * Keep this file side-effect-safe and feature-detected so modern browsers pay
 * zero runtime cost.
 */

if (typeof globalThis === 'undefined') {
  const g = typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : Function('return this')();
  Object.defineProperty(g, 'globalThis', {
    value: g,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof Object.hasOwn !== 'function') {
  Object.defineProperty(Object, 'hasOwn', {
    value(obj: object, prop: PropertyKey): boolean {
      if (obj == null) throw new TypeError('Cannot convert undefined or null to object');
      return Object.prototype.hasOwnProperty.call(Object(obj), prop);
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof Object.fromEntries !== 'function') {
  Object.defineProperty(Object, 'fromEntries', {
    value<T = unknown>(entries: Iterable<readonly [PropertyKey, T]>): Record<PropertyKey, T> {
      const out: Record<PropertyKey, T> = {};
      for (const [k, v] of entries) out[k] = v;
      return out;
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

function atPolyfill(this: ArrayLike<unknown>, index: number): unknown {
  const len = this.length >>> 0;
  let k = Math.trunc(Number(index)) || 0;
  if (k < 0) k += len;
  if (k < 0 || k >= len) return undefined;
  return this[k];
}

if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    value: atPolyfill,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof String.prototype.at !== 'function') {
  Object.defineProperty(String.prototype, 'at', {
    value: atPolyfill,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
if (typedArrayPrototype && typeof typedArrayPrototype.at !== 'function') {
  Object.defineProperty(typedArrayPrototype, 'at', {
    value: atPolyfill,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof (Array.prototype as unknown as Record<string, unknown>).findLast !== 'function') {
  Object.defineProperty(Array.prototype, 'findLast', {
    value<T>(this: T[], predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: unknown): T | undefined {
      for (let i = this.length - 1; i >= 0; i--) {
        if (predicate.call(thisArg, this[i], i, this)) return this[i];
      }
      return undefined;
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof (Array.prototype as unknown as Record<string, unknown>).findLastIndex !== 'function') {
  Object.defineProperty(Array.prototype, 'findLastIndex', {
    value<T>(this: T[], predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: unknown): number {
      for (let i = this.length - 1; i >= 0; i--) {
        if (predicate.call(thisArg, this[i], i, this)) return i;
      }
      return -1;
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof (Array.prototype as unknown as Record<string, unknown>).toSpliced !== 'function') {
  Object.defineProperty(Array.prototype, 'toSpliced', {
    value<T>(this: T[], start: number, deleteCount?: number, ...items: T[]): T[] {
      const copy = Array.prototype.slice.call(this) as T[];
      if (arguments.length === 0) return copy;
      if (arguments.length === 1) copy.splice(start);
      else copy.splice(start, deleteCount as number, ...items);
      return copy;
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof String.prototype.replaceAll !== 'function') {
  Object.defineProperty(String.prototype, 'replaceAll', {
    value(
      this: string,
      searchValue: string | RegExp,
      replaceValue: string | ((substring: string, ...args: unknown[]) => string),
    ): string {
      if (searchValue instanceof RegExp) {
        if (!searchValue.global) {
          throw new TypeError('String.prototype.replaceAll called with a non-global RegExp argument');
        }
        return this.replace(searchValue, replaceValue as string);
      }
      return this.split(String(searchValue)).join(
        typeof replaceValue === 'function'
          ? (replaceValue as (substring: string) => string)(String(searchValue))
          : String(replaceValue),
      );
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof (Promise as unknown as Record<string, unknown>).withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    value<T>(): {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    } {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

if (typeof Promise.allSettled !== 'function') {
  Object.defineProperty(Promise, 'allSettled', {
    value<T>(values: Iterable<T | PromiseLike<T>>): Promise<PromiseSettledResult<Awaited<T>>[]> {
      return Promise.all(
        Array.from(values, (value) =>
          Promise.resolve(value).then(
            (v) => ({ status: 'fulfilled' as const, value: v as Awaited<T> }),
            (reason: unknown) => ({ status: 'rejected' as const, reason }),
          ),
        ),
      );
    },
    writable: true,
    enumerable: false,
    configurable: true,
  });
}
