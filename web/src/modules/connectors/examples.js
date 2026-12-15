export const connectorSystems = {
  crm: { name: '客户关系管理', category: '业务系统', icon: 'users', color: 'var(--brand-accent)' },
  wiki: { name: '企业知识库', category: '知识协作', icon: 'book', color: 'var(--success)' },
  tickets: { name: '服务工单台', category: '业务系统', icon: 'tasks', color: 'var(--warning)' },
  warehouse: { name: '数据仓库', category: '数据分析', icon: 'database', color: 'var(--hl-fn)' },
  projects: { name: '项目空间', category: '知识协作', icon: 'folder', color: 'var(--hl-key)' },
  metrics: { name: '经营指标平台', category: '数据分析', icon: 'crosshair', color: 'var(--hl-str)' },
}

export const connectorExamples = [
  {
    id: 'crm', system: 'crm', name: '客户档案', author: '销售运营', published: true, added: true,
    summary: '查询客户档案、跟进与合同记录，为拜访和续约准备上下文。',
    tools: [
      ['find_customer', '按名称、客户编号或标签查询客户档案。'],
      ['list_contracts', '查看客户名下的合同和到期时间。'],
      ['log_visit', '向客户档案写入一条拜访记录。', true],
    ],
  },
  {
    id: 'wiki', system: 'wiki', name: '企业知识库', author: '知识运营', published: true, added: false,
    summary: '搜索团队文档、制度和操作手册，读取有权限访问的正文。',
    tools: [['search_docs', '按关键词搜索文档。'], ['read_doc', '读取文档正文。']],
  },
  {
    id: 'tickets', system: 'tickets', name: '服务工单', author: 'IT 服务台', published: true, added: false,
    summary: '追踪工单进度、查阅处理记录，或把新的问题提交给服务台。',
    tools: [['list_tickets', '查询工单与状态。'], ['create_ticket', '向服务台提交工单。', true]],
  },
  {
    id: 'warehouse', system: 'warehouse', name: '数据目录', author: '数据平台', published: true, added: false,
    summary: '查找数据表、字段口径和维护人，定位分析需要的数据。',
    tools: [['find_table', '在数据目录中查找表。'], ['describe_table', '查看字段定义与维护人。']],
  },
  {
    id: 'projects', system: 'projects', name: '项目进度', author: '项目管理办公室', published: true, added: false,
    summary: '汇总项目里程碑、任务进度和待办，便于整理周报。',
    tools: [['list_milestones', '列出项目里程碑。'], ['list_tasks', '按成员或状态筛选任务。']],
  },
  {
    id: 'metrics', system: 'metrics', name: '经营指标', author: '业务分析', published: true, added: false,
    summary: '查阅经营指标的定义，获取指定周期内的汇总值。',
    tools: [['get_definition', '查看指标定义与统计口径。'], ['get_metric', '读取指定周期的指标汇总值。']],
  },
  {
    id: 'draft', system: 'wiki', name: '新人手册', author: '我', owned: true, published: false, added: true,
    summary: '查找入职资料、团队流程和常用服务入口。',
    tools: [['search_handbook', '搜索新人手册中的条目。']],
  },
]
