// Management routes belong to the application, even when connected documents predate them.
export const managementFolder = '06-空间配置'
export const managementFolderKey = '/' + managementFolder

export const managementPages = [
  {
    id: 'workspace-settings', path: `${managementFolder}/00-配置中心.md`,
    raw: '---\ntitle: 配置中心\nslug: workspace-settings\ndescription: 管理本机代码仓库、多角色与目录范围。\nstatus: 本地配置\n---\n## 代码仓库\n\n## 我的角色与目录范围\n\n## Harness 工作约定\n\n## 保存本地配置\n',
  },
  {
    id: 'workspace-harness', path: `${managementFolder}/01-Harness管理.md`,
    raw: '---\ntitle: Harness 管理\nslug: workspace-harness\ndescription: 在页面维护工程工作规则、角色目录约束和技能。\nstatus: 团队配置\n---\n',
  },
]
