import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { InMemoryCredentialStore, InMemoryModelsStore, getApiProvider } from '@earendil-works/pi-ai/compat'

export async function createRunModelRuntime(model, apiKey) {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsStore: new InMemoryModelsStore(),
    modelsPath: null, refreshOnCreate: false,
  })
  runtime.registerProvider(model.provider, {
    api: model.api, baseUrl: model.baseUrl, models: [model],
    streamSimple: getApiProvider(model.api)?.streamSimple,
  })
  await runtime.setRuntimeApiKey(model.provider, apiKey || 'unused')
  return runtime
}
