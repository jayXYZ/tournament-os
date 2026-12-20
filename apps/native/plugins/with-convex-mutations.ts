import plugins, { type ConfigPlugin } from "expo/config-plugins.js";

// SDK 56's Android fetch uses OkHttpClientProvider and repeatable byte
// arrays. OkHttp can resend a POST if a pooled connection drops after send.
// Only the configured Convex mutation endpoint gets a one-shot body.
export function installMutationGuard(
  source: string,
  deployment: string | undefined,
) {
  if (!deployment)
    throw Error("Set EXPO_PUBLIC_CONVEX_URL before Android prebuild");
  const origin = new URL(deployment);
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.href !== origin.origin + "/" ||
    !/^[a-zA-Z0-9.:[\]-]+$/.test(origin.host)
  ) {
    throw Error("Expected a Convex HTTP(S) origin");
  }
  const marker = "// Paper Pairings Convex mutations";
  const anchor = "super.onCreate()";
  if (!source.includes(anchor)) throw Error("Missing MainApplication.onCreate");
  const guard = `${anchor}
    ${marker}
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this)
        .addInterceptor { chain ->
          val request = chain.request()
          val body = request.body
          if (request.method == "POST" && body != null &&
              request.header("Convex-Client") != null &&
              request.url.toString() == "${origin.origin}/api/mutation") {
            val once = object : okhttp3.RequestBody() {
              override fun contentType() = body.contentType()
              override fun contentLength() = body.contentLength()
              override fun writeTo(sink: okio.BufferedSink) = body.writeTo(sink)
              override fun isOneShot() = true
            }
            chain.proceed(request.newBuilder().post(once).build())
          } else {
            chain.proceed(request)
          }
        }.build()
    }`;
  if (source.includes(guard)) return source;
  if (source.includes(marker) || source.includes("setOkHttpClientFactory"))
    throw Error(
      "Review the existing Android HTTP factory and regenerate MainApplication from a clean prebuild",
    );
  return source.replace(anchor, guard);
}

export const withConvexMutations: ConfigPlugin = (config) =>
  plugins.withMainApplication(config, (mod) => {
    mod.modResults.contents = installMutationGuard(
      mod.modResults.contents,
      process.env.EXPO_PUBLIC_CONVEX_URL,
    );
    return mod;
  });
