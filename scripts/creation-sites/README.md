# 三站发布

主站镜像沿用 `scripts/release_bundle.py` 的源码清单。工作台和画布分别从对应 Git 提交运行 `npm run build:magirouter`。两个静态包各自以 `index.html` 为根入口，画布还需要独立的 `asset-bridge.html`。保留三份提交号、包校验值及原版本以便核对和回滚。

## 生成配置

使用 Python 3.9 或更高版本，从本目录运行下面的命令。示例使用文档专用地址，实际发布时传入目标域名、源站证书名称、端口及两台机器的地址。输出目录必须是仓库外的新目录。

```sh
python3 render.py /tmp/creation-example \
  --domain example.org --origin-name example-origin --origin-port 9443 \
  --origin-ip 192.0.2.1 --edge-ip 192.0.2.2
python3 -B -m unittest discover -p 'test_*.py'
```

模板针对现有站点布局。使用前应核对服务器路径、证书、站点名称、上游连接和公共页面文案。运行环境配置、证书、凭据、日志及渲染结果保存在发布环境中。

## 发布和回退

1. 比对现用入口与渲染结果，保留当前镜像、静态站点、导航设置、配置和可读数据库备份。确认回滚版本可以使用升级后的数据库。
2. 先发布主站，再发布画布和工作台，两个子站的收藏等数据接口由主站提供。主站只替换应用镜像，确认服务健康和数据迁移完成。将源站配置、公共页面和入口片段更新到对应路径，校验 `nginx -t` 后重载。`install-origin.sh` 供首次安装使用。
3. 在源站分别运行 `sh deploy-magicanva.sh canvas.tar.gz` 和 `sh deploy-magistudio.sh workspace.tar.gz`，检查实际返回的 HTML 和脚本。两个脚本会保留上一版资源并在校验失败时恢复原目录。清理旧版本时保留 `.previous` 下符号链接指向的目录。
4. 更新边缘入口，核对 `/canvas` 和 `/workspace` 补斜杠后保留查询参数。对每个网页域名运行 `python3 verify-creation-sites.py https://example.org`。两个入口和素材桥均通过后再启用导航，使用 `--require-navigation` 复验。另行确认登录回跳、跨站交接、刷新保存和原任务续查。
5. 任一环节失败时，先撤回对外导航变更，再按切换的相反顺序恢复备份并复核。恢复应用时保留当前业务数据，避免覆盖上线期间产生的记录。
