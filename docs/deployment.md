# Supabase 部署与手机使用

## 连接云端存储

1. 创建专用 Supabase 项目。在 SQL Editor 中执行 [数据库迁移](../supabase/migrations/20261202000000_journal.sql)。迁移会建立日记、周期和症状表及私有 `journal-images` 存储桶，并限制匿名角色访问。
2. 将仓库根目录的 `.env.example` 复制为 `.env`，或在托管环境中设置变量。配置 `SUPABASE_URL`，以及新版 `SUPABASE_SECRET_KEY` 或旧版 `SUPABASE_SERVICE_ROLE_KEY`。密钥只由 Node 进程读取。
3. 在仓库根目录运行 `npm ci`、`npm run build` 和 `npm start`。打开首页，确认「设置」显示 Supabase。用临时记录和图片验证写入、刷新和删除。
4. 将生产服务放在仅自己可访问的 HTTPS 入口后，例如由个人 VPN 或访问控制保护的反向代理。代理保留请求的 Host 时，将该域名填入 `APP_ALLOWED_HOST`。保持服务监听回环地址，或者仅在受控的私有容器网络中开放。应用内没有登录，能访问该服务的人都能读写单人数据。
5. 用手机访问配置的 HTTPS 地址，通过浏览器菜单选择「安装应用」或「添加到主屏幕」。

若使用受限制的云环境网络，在环境设置中允许该 Supabase 项目的实际主机名，例如 `你的项目标识.supabase.co`。托管平台提供的服务器环境变量必须对 Node 进程可用，且不得用 `VITE_` 前缀。

## 部署到 Netlify

1. 在 Netlify 导入 GitHub 仓库，生产分支选 `main`，以仓库根目录为基础目录。私有日记站点在写入运行时密钥前，先在站点的 **Password Protection** 中选择 **Protect all deploys**。如果使用团队登录，获准访问的团队应只有你的账号。
2. 在 Netlify **Environment variables** 为 Functions 运行时配置 `SUPABASE_URL` 和 `SUPABASE_SECRET_KEY`，将密钥标记为敏感值。生产部署需要这两项。当前浏览器和构建命令均无需 Supabase 变量。
3. 触发部署。`netlify.toml` 会运行 `npm run build`、发布 `dist` 并部署 `netlify/functions` 下的三个函数。页面继续访问同源的 `/api/status`、`/api/data` 和 `/api/images/*`。
4. 在未登录的浏览器中确认站点和 API 路径都受保护，同时检查可直接调用的 `/.netlify/functions/*` 路径。再用你的账号打开站点，确认「设置」显示 Supabase，并验证一条日记和一张图片能够在刷新后读取。

本地开发使用 `npm ci` 和 `npm run dev`。如需单独重跑函数测试，在仓库根目录执行 `npm run test:functions`。 `npm test` 包含全部单元测试和函数测试。

Netlify 上的图片上传会使用限时签名地址将原图送到私有 Storage。浏览器只接收单个对象的上传授权。保存日记时，服务器校验对象的大小、格式和签名，再写入图片关联。浏览器仍通过同源 API 读取图片。

## 数据与备份

云端记录和浏览器记录分别保存。切换前可在「设置」导出包含原图的 JSON，切换后导入。导入会替换当前记录和设置，并要求确认。请把备份作为个人健康数据保管。

每条日记可附最多 6 张图片，每张最多 8 MB。独立 Node 服务的单次保存请求上限为 96 MiB。Netlify 函数的单次保存元数据上限为 5 MiB，原图单独上传。超大备份可保留原始文件并通过分批录入迁移。已删除或替换的原图由服务器从存储桶清理。若存储端暂时不可用，数据库保留清理队列，并在后续保存时重试。签名上传完成后，如果页面关闭或网络中断导致记录未提交，私有桶中可能留有未关联对象。
