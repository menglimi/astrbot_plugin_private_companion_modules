# 陪伴小屋可选模块

在「陪伴小屋 → 外观与设置 → 可选模块」或「角色工坊 → 管理模块」中选择单个模块下载、更新或移除。AstrBot 按 Dashboard 账号将模块保存在插件数据目录。已安装的模块可以离线加载，移除模块后保留角色和草稿。

| 模块 | 功能 | 当前版本 |
| --- | --- | --- |
| [角色动画工作台](modules/role-animation-studio) | 新建角色、添加服装、选择动作模板和审核结果 | 1.0.2 |
| [MiSans 字体](modules/misans-fonts) | 小屋界面的常规和半粗字体 | 1.0.0 |

## 独立更新

每个模块存放在 modules 下的独立目录。模块目录中的 manifest.json 记录版本、文件路径、字节数和 SHA-256。插件按 [catalog.json](catalog.json) 所指的版本标签下载该模块的清单与资源，全部校验通过后才替换已安装的版本。

发布更新时，先更新对应模块的资源、版本与清单，提交后为该提交创建新的「模块 ID-v版本号」标签，例如 role-animation-studio-v1.0.2。确认标签中的文件可下载后，再更新主分支的目录索引。已发布标签保持固定。

仓库自有代码的授权见 [LICENSE](LICENSE)。第三方库及字体的许可随模块分发。[MiSans 字体许可](modules/misans-fonts/MiSans-license.pdf)
