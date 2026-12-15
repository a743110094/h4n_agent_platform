/**
 * GenUI 组件注册表（只在动态 chunk 里加载）。
 *
 * defineRegistry 的渲染函数是在子组件 render 里调用的，不能直接当组件 setup
 * 用 useBoundProp —— 所以每个 registry 项只负责把已解析的 props / bindings
 * 传给真正的 Vue 组件（组件自己在 setup() 里调 useBoundProp）。
 */
import { defineRegistry } from '@json-render/vue'
import { h } from 'vue'

import { genuiCatalog } from '@genui/catalog.js'

import GenButtonGroup from './components/GenButtonGroup.vue'
import GenCheckboxGroup from './components/GenCheckboxGroup.vue'
import GenDate from './components/GenDate.vue'
import GenFieldError from './components/GenFieldError.vue'
import GenFieldset from './components/GenFieldset.vue'
import GenFileArtifactPicker from './components/GenFileArtifactPicker.vue'
import GenHint from './components/GenHint.vue'
import GenInput from './components/GenInput.vue'
import GenNumber from './components/GenNumber.vue'
import GenRadioGroup from './components/GenRadioGroup.vue'
import GenReadOnlySummary from './components/GenReadOnlySummary.vue'
import GenSelect from './components/GenSelect.vue'
import GenSlider from './components/GenSlider.vue'
import GenSwitch from './components/GenSwitch.vue'
import GenTagInput from './components/GenTagInput.vue'
import GenTextarea from './components/GenTextarea.vue'

const components = {
  GenFieldset,
  GenInput,
  GenTextarea,
  GenNumber,
  GenDate,
  GenSwitch,
  GenRadioGroup,
  GenSelect,
  GenCheckboxGroup,
  GenTagInput,
  GenSlider,
  GenFileArtifactPicker,
  GenButtonGroup,
  GenHint,
  GenFieldError,
  GenReadOnlySummary,
}

const registryOptions = {}
for (const [name, component] of Object.entries(components)) {
  registryOptions[name] = (ctx) => {
    const props = { ...ctx.props }
    // 只有 `$bindState` 绑定的 prop 才有 binding（例如输入控件的 value）
    if (ctx.bindings?.value) props.binding = ctx.bindings.value
    if (name === 'GenButtonGroup') {
      props.onSubmit = () => ctx.emit('submit')
      props.onCancel = () => ctx.emit('cancel')
    }
    // 容器组件（GenFieldset）的 children 走默认插槽
    const children = ctx.children && ctx.children.length ? { default: () => ctx.children } : undefined
    return h(component, props, children)
  }
}

export const { registry } = defineRegistry(genuiCatalog, { components: registryOptions })
