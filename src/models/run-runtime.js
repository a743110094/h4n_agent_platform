import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { InMemoryCredentialStore, InMemoryModelsStore, getApiProvider } from '@earendil-works/pi-ai/compat'

/**
 * 从**模型记录自身**的 api/provider 取分发实现。
 *
 * pi-ai 的 compat 注册表是全局按 api 分发的：如果假模型和真模型都用
 * `openai-completions`，后注册的会把先注册的顶掉，之后即使开关关掉，
 * 真模型也会落进假 provider。所以真假各用自己的 api 标识，这里只按
 * 当前这条记录取，不切换、不改写全局注册表。
 */
export async function createRunModelRuntime(model, apiKey) {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsStore: new InMemoryModelsStore(),
    modelsPath: null, refreshOnCreate: false,
  })
  const apiProvider = getApiProvider(model.api)
  runtime.registerProvider(model.provider, {
    api: model.api, baseUrl: model.baseUrl, models: [model],
    streamSimple: apiProvider?.streamSimple,
    // provider-composer 对扩展 provider 的 stream 也走 extension.streamSimple
    ...(apiProvider?.stream ? { stream: apiProvider.stream } : {}),
  })
  await runtime.setRuntimeApiKey(model.provider, apiKey || 'unused')
  return runtime
}
