# 日常与周期 · LifeCycle Journal

单人使用的中文生活日记与周期记录 PWA。使用私人 PIN 或密码解锁，记录和图片保存在私有 Supabase 项目。

## 本地开发

需要 Node.js 22.18 或更新版本。先按部署说明配置 Supabase，在仓库根目录运行：

```sh
npm ci
npm run dev
```

用浏览器打开开发服务器输出的地址并解锁。没有 Supabase 配置时，可以用单独的开发 PIN 和 `JOURNAL_LOCAL_MODE=1`，让开发数据和原图保存在当前浏览器的 IndexedDB。每个设备、浏览器和网址各有自己的本地数据。可在「设置」导出备份，再导入其他环境。

```sh
npm test
npm run build
npm start
```

生产服务器默认监听 `127.0.0.1:4173`。PWA 安装依赖支持的浏览器和 HTTPS，开发时可使用 localhost。生产构建提供应用清单与图标。离线打开和自动同步留到后续版本。

## Supabase 和手机访问

[部署说明](docs/deployment.md)介绍数据库迁移、私有 Storage、Netlify 部署、环境变量和手机使用方式。
