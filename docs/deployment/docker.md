# Docker 部署说明

## 部署结构

- 后端：构建为 Docker 镜像，由 `compose.yml` 运行，容器监听 `13000`
- H5：构建为 Docker 镜像，镜像内 Nginx 提供静态文件并把 `/api/` 转发到后端
- 服务器 Nginx：把域名请求代理到前端容器的 `127.0.0.1:18080`
- 持久化：Docker 命名卷 `douyin-parser-browser-data` 保存抖音浏览器会话，`douyin-parser-backend-temp` 保存临时媒体文件

微信小程序和抖音小程序仍使用各自的 UniApp 构建产物，不属于 Docker 运行服务。

## 本地构建后端镜像

先启动 Docker Engine，然后在仓库根目录执行：

```bash
test -f backend/.env || cp backend/.env.example backend/.env
docker compose build backend
docker compose up -d backend
docker compose ps
curl http://127.0.0.1:13000/api/health
```

PowerShell 创建配置文件：

```powershell
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
docker compose build backend
docker compose up -d backend
```

不要把 `backend/.env`、Cookie 或浏览器会话目录提交到 Git。停止服务时使用 `docker compose down`，不要使用 `docker compose down -v`，后者会删除持久化卷。

## 服务器 Nginx

服务器 Nginx 的 HTTPS `server` 块至少需要：

```nginx
location / {
    proxy_pass http://127.0.0.1:18080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 360s;
}
```

证书、域名、访问日志等已有 Nginx 配置按服务器现状保留。

## GitHub Actions 镜像发布

推送到 `master` 后，[镜像发布工作流](../../.github/workflows/publish-images.yml) 构建两份镜像，验证 H5 首页和经前端 Nginx 转发的 `/api/health`，再以同一个提交 SHA 为标签推送到 GHCR。

## 服务器更新

服务器目前手动更新。在 Compose 文件所在目录，将 `YOUR_COMMIT_SHA` 替换为 Actions 成功发布的提交 SHA。私有镜像需要先在服务器登录 GHCR。

```bash
export IMAGE_TAG=YOUR_COMMIT_SHA
docker compose pull backend frontend
docker compose up -d --no-build --pull never --wait --wait-timeout 120
docker compose ps
curl --fail http://127.0.0.1:18080/api/health
```

回滚时，把 `IMAGE_TAG` 改为上一版成功发布的 SHA，再执行相同命令。宿主机 Nginx 配置有变更时才需要重新加载。

## 已知限制

- Docker Engine 未运行时无法执行镜像构建和容器启动验证
- 云服务器 SSH 自动部署尚未接入
- 生产环境仍需单独配置 HTTPS、域名、模型 API Key 和抖音会话
