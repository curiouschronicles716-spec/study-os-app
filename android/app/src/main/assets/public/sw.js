/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-43e44e5a'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "cb1d36872560a398722a35876f11308e"
  }, {
    "url": "pwa-512x512.png",
    "revision": "6271159f7aafcf1e1ca11595af458cb1"
  }, {
    "url": "pwa-192x192.png",
    "revision": "78213e36d38e89d38e16814ac8e1811d"
  }, {
    "url": "index.html",
    "revision": "611abaa5569913f9eecb419b3216fdb4"
  }, {
    "url": "icon.svg",
    "revision": "b066194806cf4e8824a220e46b5efcf8"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "4e9acd0380b24b99d7074717f26e9613"
  }, {
    "url": "assets/pdf.worker.min-R1QT1z2X.js",
    "revision": null
  }, {
    "url": "assets/pdf.worker.min-B5Yc7dP4.mjs",
    "revision": null
  }, {
    "url": "assets/index-CTeCG58q.js",
    "revision": null
  }, {
    "url": "assets/index-CLX9XMX4.css",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "4e9acd0380b24b99d7074717f26e9613"
  }, {
    "url": "icon.svg",
    "revision": "b066194806cf4e8824a220e46b5efcf8"
  }, {
    "url": "pwa-192x192.png",
    "revision": "78213e36d38e89d38e16814ac8e1811d"
  }, {
    "url": "pwa-512x512.png",
    "revision": "6271159f7aafcf1e1ca11595af458cb1"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "cb1d36872560a398722a35876f11308e"
  }, {
    "url": "manifest.webmanifest",
    "revision": "6cc5a8ba17744e12dbff3444c9114df5"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(({
    url
  }) => url.pathname.startsWith("/api/"), new workbox.NetworkOnly(), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
