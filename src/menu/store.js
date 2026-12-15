/**
 * 侧栏菜单：这个部署**有哪些项**（清单在本文件里），以及**哪些现在显示**（配在库里）。
 *
 * ── 为什么清单位于服务端 ────────────────────────────────────────────────
 *
 * 从前后台各写一份的失败方式是很具体的：前端写死一串按钮，后台另存一份"显示哪几个"，
 * 于是加一项要改两个文件 —— 漏改的那一处表现成"后台明明开了，界面上没有"，
 * 或者反过来"界面上有一个后台管不到、谁也藏不掉的入口"。所以清单只有一份，住在这里；
 * 前端拿到什么画什么，一个菜单项都不认识（见 web/src/stores/menu.js）。
 *
 * ── 为什么管理员只能开关，不能凭空加一项 ────────────────────────────────
 *
 * 每一项都对应界面里一段真东西：`target` 说清点下去去的是哪一页。凭空加一项出来，
 * 前端不认识它的 target，点了不会有任何反应 —— 而在配置页上那看起来是"保存成功了"。
 * 所以这一版的可配置面只有两件：**显示 / 隐藏**，以及**先后顺序**。
 *
 * ── 显隐性不是权限 ──────────────────────────────────────────────────────
 *
 * 这里**不做 RBAC**，也不该被当成 RBAC：隐藏只是不画那个入口，接口该拦的照旧自己拦
 * （`/v1/admin/*` 仍然每一次都查一遍角色）。这条边界要守住，否则它会慢慢长成
 * 第二套权限系统 —— 而"我把它藏起来了"永远不等于"他打不开"。
 * 真需要权限的时候，该加的是一个带主体（用户 / 分组）的授权模型，不是把
 * 一个全局的显示开关硬掰成它。
 *
 * ── 哪些项看得见，配置说了不算 ──────────────────────────────────────────
 *
 * 除了这里的开关，每一项还有一条**与配置无关**的判据：这个部署有没有启用那个功能
 * （healthz 的 features）、以及这一项是不是只给管理员。没启用记忆的部署，
 * 管理员怎么开都不会冒出「长期记忆」；配置页上会如实写"本部署未启用"，
 * 而不是给他一个点了没反应的开关。
 */
import { requireStorage } from '../persistence/storage.js'

/** KV 里的集合名。全局集合（owner 为空串）：菜单是部署级的，不分人 */
const COLLECTION = 'menu_items'

/**
 * 菜单清单。**唯一的一份**，见文件头。
 *
 *   id        配置与存储用的键。一旦上线就不要再改 —— 库里存的是它
 *   label     界面上那行字
 *   icon      AppIcon 的名字（前端只认名字，不认内容）
 *   target    点下去去哪一页（`state.view` 的取值）。前端拿它去 dispatch
 *             （见 web/src/stores/app.js:openMenuItem），所以它的取值与前端那一张表
 *             是对齐的，加一项要两边一起改
 *   badge     那行数字从哪儿来。值是前端侧的一个键（见 stores/menu.js 的 BADGES），
 *             空串 = 不画数字。服务端不知道、也不需要知道那些数是多少
 *   feature   healthz features 里的开关名。空串 = 这个部署总有这一项
 *   role      `admin` = 只给管理员看（判定用登录态里的角色，与服务端别处一致）
 *   canHide   false = 不许隐藏。今天只有管理员控制台是 false，理由见那一项上的注释
 *   hint      配置页上的一句话：这一项是什么
 */
export const MENU_CATALOG = [
  {
    id: 'skills',
    label: '技能',
    icon: 'puzzle',
    target: 'skills',
    badge: 'skills',
    feature: '',
    hint: '技能：这段对话能用的工具与提示。任何部署都有。',
  },
  {
    id: 'memory',
    label: '记忆管理',
    icon: 'brain',
    target: 'memory',
    badge: 'memory',
    feature: 'memory',
    hint: '长期记忆：写进 MEMORY.md 的那些话，每轮都带着。',
  },
  {
    id: 'cron',
    label: '定时任务',
    icon: 'clock',
    target: 'cron',
    badge: 'crons',
    feature: 'cron',
    hint: '定时任务：到点自动跑一轮的那张表。',
  },
  {
    id: 'artifacts',
    label: '作品',
    icon: 'app-window',
    target: 'artifacts',
    badge: 'artifacts',
    feature: 'artifacts',
    hint: '作品库：模型产出的页面与文档。',
  },
  {
    id: 'market',
    label: '作品市场',
    icon: 'store',
    target: 'market',
    badge: '',
    feature: 'artifactMarket',
    hint: '作品市场：别人发布出来的作品。不带数字 —— 那不是这个人的东西。',
  },
  {
    id: 'agents',
    label: '智能体应用',
    icon: 'sparkle',
    target: 'agents',
    badge: '',
    feature: 'agents',
    hint: '智能体应用：这个部署里可用的 agent 角色。',
  },
  {
    id: 'connectors',
    label: '生态连接器',
    icon: 'plug',
    target: 'connectors',
    badge: '',
    /**
     * **不挂 feature**：没有接 MCP 的部署也画这一项，进去是一页说明
     * （与侧栏从前的行为一致 —— 那一项从来没有 v-if）。挂上 'mcp' 会让
     * "没配连接器的部署里根本没有这个入口"，而它正是去配连接器的地方。
     */
    feature: '',
    hint: '生态连接器：接进来的 MCP 服务。没接的时候进去也有一页说明。',
  },
  {
    id: 'admin',
    label: '管理员控制台',
    icon: 'shield',
    target: 'admin',
    badge: 'adminUsers',
    feature: '',
    role: 'admin',
    /**
     * 不许隐藏。
     *
     * 与"不能禁用自己"同一个道理：藏在配置页里的那一项，正是回到配置页的入口。
     * 藏掉之后地址 `/admin/menu` 仍然打得开（路由是公开的地址，不是这个按钮），
     * 但下一个管理员不会知道要去手打它 —— 而他会以为是权限出了问题。
     * 挡住这一步比事后写一段说明便宜。
     */
    canHide: false,
    hint: '管理台：账号、模型、分组、用量、审计、系统设置、菜单。只给管理员看，且不能隐藏。',
  },
]

/** 只回前端要画的字段。**配置项（enabled / order / updatedAt）不下发** —— 那是管理台的事 */
export function toPublicItem(item) {
  return {
    id: item.id,
    label: item.label,
    icon: item.icon,
    target: item.target,
    badge: item.badge || '',
  }
}

/**
 * @param {object} params
 * @param {object} params.storage 见 persistence/storage.js
 * @param {object} [params.logger]
 */
export function createMenuStore({ storage, logger = console }) {
  requireStorage(storage, 'createMenuStore')
  const map = storage.globalMap(COLLECTION)

  /** 库里那些覆盖：id → { enabled?, order? }。没配过的项不在里面（= 用默认） */
  async function overrides() {
    const records = await map.all()
    return new Map(records.map((record) => [String(record.id), record]))
  }

  /**
   * 目录 + 覆盖，排好、并把 order 归一成 0..n-1。
   *
   * 归一放在**读**这一侧而不是写那一侧：手改过库、或者别的副本写进一个奇怪的
   * order 时，读出来仍然是稠密的。归一之后前端拿到的就是一个能让"上移/下移"
   * 直接算下标的数组（见 stores/menu.js:moveMenuItem）。
   */
  async function merged() {
    const saved = await overrides()
    const items = MENU_CATALOG.map((entry, index) => {
      const record = saved.get(entry.id) || {}
      return {
        ...entry,
        // 没配过 = 显示。**只有明确的 false 才算隐藏** —— 这条兜底让"后来新加的
        // 一项"在升级上来的部署里直接可见，而不是因为库里没有它的记录就消失
        enabled: record.enabled === undefined ? true : Boolean(record.enabled),
        order: Number.isFinite(Number(record.order)) ? Number(record.order) : index,
        updatedAt: Number(record.updatedAt) || 0,
        updatedBy: record.updatedBy || '',
      }
    })
    items.sort((a, b) => (a.order - b.order) || (catalogIndex(a) - catalogIndex(b)))
    return items.map((item, index) => ({ ...item, order: index }))
  }

  function catalogIndex(item) {
    return MENU_CATALOG.findIndex((entry) => entry.id === item.id)
  }

  /**
   * 这一项为什么看不见（空串 = 看得见）。
   *
   * 两件与配置无关的事：这个部署有没有那个功能、这一项是不是只给管理员。
   * 它们**不写进库**：库说的是"管理员想不想显示"，这里是"能不能显示"。
   * 混在一起的话，一次部署降级（关了 artifacts）会把管理员的配置悄悄改掉。
   */
  function unavailableReason(entry, { features = {}, isAdmin = false }) {
    if (entry.role === 'admin' && !isAdmin) return '只有管理员能看到这一项'
    if (entry.feature && !features[entry.feature]) return '本部署没有启用这个功能，它对谁都不显示'
    return ''
  }

  return {
    /**
     * 给某个用户看的菜单：**已过滤**（开关、功能、角色都算过），只留要画的字段。
     *
     * 过滤放在服务端而不是把全表给前端、让它自己判：那样每条判据都要在前端再写一遍
     * （`features.memory`、`role === 'admin'`…），而两边迟早会有一处对不上 ——
     * 那表现为"某一项对某些人可见、对某些人 404"，是最难复现的一类问题。
     */
    async visible({ features = {}, isAdmin = false } = {}) {
      const items = await merged()
      return items
        .filter((item) => item.enabled && !unavailableReason(item, { features, isAdmin }))
        .map(toPublicItem)
    },

    /**
     * 管理台「菜单」页要的完整清单：隐藏的也在里面，看不见的也在里面
     * （不带原因写清楚，管理员会以为是自己的开关坏了）。
     */
    async adminList({ features = {}, isAdmin = false } = {}) {
      const items = await merged()
      return items.map((item) => ({
        ...toPublicItem(item),
        enabled: item.enabled,
        order: item.order,
        canHide: item.canHide !== false,
        hint: item.hint || '',
        /**
         * 配置管不着的那条判据。`available` 为 false 时界面上那个开关仍在，
         * 但要标出来"开了也不会出现" —— 藏掉开关的话，管理员会以为这一项
         * 已经被自己删了。
         */
        available: !unavailableReason(item, { features, isAdmin }),
        unavailableReason: unavailableReason(item, { features, isAdmin }),
        updatedAt: item.updatedAt,
        updatedBy: item.updatedBy,
      }))
    },

    /**
     * 改一批（显示 / 隐藏、先后顺序）。
     *
     * 一次能带多项，因为"上移一格"本来就是两项的交换（见 stores/menu.js）。
     * 只改一项的 order 也能用，但那一项与挤到同一个位置的那一项靠目录顺序决胜 ——
     * 所以真正的"调顺序"最好把两项的 order 都给出来。
     *
     * @param {Array<{id: string, enabled?: boolean, order?: number}>} list
     */
    async patch(list, { actor = '' } = {}) {
      if (!Array.isArray(list)) throw new Error('items 必须是一个数组')
      if (!list.length) throw new Error('没有可更新的菜单项')

      const known = new Map(MENU_CATALOG.map((entry) => [entry.id, entry]))
      const wanted = new Map()
      for (const raw of list) {
        const id = String(raw?.id || '')
        const entry = known.get(id)
        if (!entry) throw new Error(`没有这个菜单项：${id || '（空）'}`)
        const next = {}
        if (raw.enabled !== undefined) {
          /**
           * 不许隐藏"藏了就没入口回来"的那一项（今天只有管理员控制台）。
           * 报错而不是静默忽略：静默的话，管理员按了保存、提示"已保存"，
           * 而屏幕上那一行还是亮的 —— 他会以为这个开关坏了。
           */
          if (!raw.enabled && entry.canHide === false) {
            throw new Error(`「${entry.label}」不能隐藏 —— 它是回到这个配置页的入口`)
          }
          next.enabled = Boolean(raw.enabled)
        }
        if (raw.order !== undefined) {
          const order = Number(raw.order)
          if (!Number.isFinite(order)) throw new Error('order 必须是数字')
          next.order = order
        }
        if (!Object.keys(next).length) throw new Error(`菜单项 ${id} 没有可更新的字段（enabled / order）`)
        wanted.set(id, next)
      }

      const now = Date.now()
      const current = await merged()
      /** 改之前的顺序。用来判断"这次到底动了谁" —— 与库里有没有记录无关 */
      const before = new Map(current.map((item) => [item.id, item.order]))
      const next = current.map((item) => {
        const patch = wanted.get(item.id)
        return patch ? { ...item, ...patch } : item
      })
      next.sort((a, b) => (a.order - b.order) || (catalogIndex(a) - catalogIndex(b)))

      const saved = await overrides()
      for (const [index, item] of next.entries()) {
        const record = saved.get(item.id)
        const isTouched = wanted.has(item.id)
        /**
         * 归一之后的顺序与改之前不一样 = 这一次真的挪了它。
         *
         * 判据拿的是**改之前算出来的顺序**，不是库里存的那一行：没配过的项库里
         * 本来就没有记录，拿它比的话，第一次保存会把目录里每一项都当成"变了"写一遍 ——
         * 于是在一张空表上点一下开关，就多出八行 `updatedBy`，看着像谁动过全部。
         */
        const moved = before.get(item.id) !== index
        if (!isTouched && !moved) continue
        const payload = { id: item.id, order: index }
        if (isTouched) {
          // 只有"被点名的那一项"才写 enabled 与"谁改的"；被顺带重编号的那些
          // 只记新的 order —— 没人选过它们，给它们记一个 updatedBy 是在说谎
          if (wanted.get(item.id).enabled !== undefined) payload.enabled = wanted.get(item.id).enabled
          payload.updatedAt = now
          if (actor) payload.updatedBy = actor
        }
        /**
         * 没配过的项是**新建**，不是合并 —— merge 只改已存在的行（见 prisma-map），
         * 在一张空表上它对谁都回 null，于是第一次保存会一声不响地什么都不写。
         */
        if (record) await map.merge(item.id, payload)
        else await map.put(item.id, payload)
      }
      logger.info?.('保存界面菜单配置', { by: actor, items: [...wanted.keys()] })
      return true
    },

    /** 恢复默认：把覆盖整张删掉。默认 = 全部显示、按目录顺序 */
    async reset({ actor = '' } = {}) {
      const records = await map.all()
      for (const record of records) await map.delete(String(record.id))
      logger.info?.('界面菜单配置恢复默认', { by: actor, cleared: records.length })
      return records.length
    },
  }
}
