# Supabase 部署与手机使用

## 数据库

已有日记数据的项目，在 Supabase SQL Editor 执行 [单用户访问保护迁移](../supabase/migrations/20261203000000_journal_access.sql) 一次。新建项目先执行 [初始数据库迁移](../supabase/migrations/20261202000000_journal.sql)。访问保护迁移只增加会话和尝试次数表与对应函数，保留现有单用户数据和私有 `journal-images` 桶。

部署提醒功能前，在 Supabase SQL Editor 执行 [提醒迁移](../supabase/migrations/20261208000000_journal_reminders.sql) 一次。迁移新增仅服务端可访问的 `journal_reminders`，保存单用户开关、上次活动和导出时间、提醒处理状态及可选通知订阅。现有日记、图片、周期和访问保护表保持原样。

## 部署到 Netlify

1. 在 Netlify 的 **Environment variables** 为 **Functions** 运行时配置 `SUPABASE_URL`、`SUPABASE_SECRET_KEY` 和 `APP_ACCESS_PIN`。将后两项标记为敏感值。PIN 或密码至少 8 个字符，建议使用较长、随机的值。将真实的 PIN 留在 Netlify 设置中。
2. 使用 GitHub 仓库根目录作为基础目录，生产分支选 `main`。`netlify.toml` 会运行 `npm run build`、发布 `dist` 并部署 `netlify/functions`。浏览器构建无需配置 Supabase 变量。
3. 触发部署后，在无痕窗口打开站点并输入 PIN。刷新页面应保持解锁。打开「设置」选择「锁定应用」可撤销当前会话。会话最多持续 12 小时。输入错误 5 次后会触发全站限速，窗口为 15 分钟。
4. 手机浏览器登录后的应用可通过菜单选择「安装应用」或「添加到主屏幕」。

`POST /api/unlock` 用于验证 PIN，旧版 `POST /_unlock` 继续可用。其余 `/api/*` 请求需要有效会话，包括 `GET /api/session` 和 `DELETE /api/session`。Cookie 具有 HttpOnly、Secure 和 SameSite=Strict 属性。服务器仅在私有表保存会话摘要。更换 PIN 后，旧 Cookie 立即失效。更改 Netlify 环境变量后需要重新部署 Production。

可在不携带 Cookie 的终端验证保护。将域名换成你的 Netlify 站点地址，以下请求均应返回 HTTP 401。

```sh
site='https://your-site.netlify.app'
for path in \
  /api/status \
  /api/data \
  /api/images/00000000-0000-0000-0000-000000000001 \
  /api/session \
  /api/reminders \
  /.netlify/functions/data
do
  curl -sS -o /dev/null -w "%{http_code} $path\n" "$site$path"
done
```

## 提醒和可选后台推送

应用内提醒在解锁、切回页面、日期变化或保存记录后检查。提醒开关默认关闭。浏览器无须授予通知权限即可使用卡片。

后台系统通知使用 Netlify Production 定时函数，每日记录提醒每分钟检查一次，其他提醒和测试通知仍每 15 分钟检查。正式站点首次使用提醒 API 或运行定时任务时，会生成独立的 VAPID 密钥并保存在 Supabase 私有提醒记录里，浏览器只获取公钥。已有一整套自管 VAPID 配置时，可以继续用 Netlify **Production / Functions** 的 `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` 和 `VAPID_SUBJECT`。设置页可以订阅当前浏览器，新的订阅会替换上一个设备的订阅。

用 Android Chrome 解锁正式站点，在「设置 → 提醒设置」选好提醒，再点击「开启系统通知」并允许通知。点击「发送测试通知」后关闭应用，等待下次定时检查。收到「后台通知测试成功」表示手机在应用关闭时也能接收。无需改动真实日记日期。普通锁屏通知仅显示通用提示。Netlify Deploy Preview 不会按时间表自动运行。

开启「每日记录提醒」后，可保存任意分钟的本地时间，默认 20:00。一天最多发送一次，当天已有日记也照常提醒。更换时区后，打开手机上的应用更新后台检查所用的时区。测试每日通知时，保存一个几分钟后的时间，再关闭应用；设备收到「今天的记录时间到了，记下此刻的生活吧。」即完成验证。

用测试数据逐项验收应用内提醒：

1. 在新环境首次打开「设置」，确认提醒开关全关。开启一个提醒，刷新后检查开关状态。
2. 在没有完整经期时检查「记录更多完整周期后即可预测」。添加间隔 28 天的两次完整经期，确认周期页生成日期。编辑一个开始日期，再删除一条测试经期，检查预测更新和消失。
3. 把普通日记最后新增时间设置为 3 天前，确认出现温和提示。点击「知道了」后刷新，确认卡片不重复出现。新增普通日记后，以新增时间为起点等待或模拟新的 3 天间隔。
4. 把最近导出时间设置为 30 天前，确认备份卡片跳到「导出为 JSON」。导出 JSON 或 CSV 后，确认最近导出时间更新且卡片消失。
5. 在已配置后台推送的站点上拒绝 Chrome 通知权限后刷新。确认拒绝说明可见，开启的应用内提醒仍可显示。

## 本地开发

运行 `npm ci` 后可用 `npm run test:functions` 单独运行函数测试，或用 `npm test` 运行全部测试。需要浏览器本地测试时，使用独立的开发 PIN，并在没有 Supabase 配置时显式启用 `JOURNAL_LOCAL_MODE=1`。本地测试请使用支持 Secure Cookie 的 localhost 或 HTTPS。独立 Node 服务可通过 `npm run build` 与 `npm start` 启动，生产访问使用 HTTPS。

## 数据与备份

云端记录和浏览器记录分别保存。切换前可在「设置」导出包含原图的 JSON，切换后导入。导入会替换当前记录和设置，并要求确认。请把备份作为个人健康数据保管。

每条日记可附最多 6 张图片，每张最多 8 MB。Netlify 使用限时签名地址将原图送到私有 Storage，保存关联时服务器校验对象，读取仍通过受保护的同源 API。Netlify 函数的单次保存元数据上限为 5 MiB，原图单独上传。独立 Node 服务的单次保存请求上限为 96 MiB。删除或替换的原图由服务器从存储桶清理。若存储端暂时不可用，数据库保留清理队列，并在后续保存时重试。
