# WebObsidian 懒猫微服适配器

一个兼容 Obsidian 使用习惯的自托管 Web 笔记应用，适合把个人 Markdown 知识库、附件和分享能力放到同一个私有实例中。应用包名为 `cloud.lazycat.app.webobsidian1`，上游为 [xnohat/webobsidian](https://github.com/xnohat/webobsidian)。

## 安装后如何使用

1. 在懒猫客户端打开 WebObsidian，为自己的实例设置主密码。登录只需要密码。懒猫在应用确认设密或登录成功后按微服用户保存密码。之后再次打开可自动登录，在应用设置中成功改密也会更新保存的密码。
2. 把 Markdown 笔记、附件和已有知识库中的目录复制到自己网盘的 `WebObsidian1Vault`。也可以直接在编辑器里创建笔记。服务将该目录固定挂载为 `/vault`，配置、索引和分享记录保存在实例的数据目录 `/data`。旧包用户可以先复制笔记和附件，再在本实例创建分享链接。
3. 插入画布图片时可选网盘或本地文件。保存时可在支持的操作中选择网盘位置。共享网盘目录遵循当前用户的读写权限。
4. 在笔记的分享对话框中创建链接，可设置分享密码或撤销链接。访客可凭链接阅读对应内容。微服只对外放行 `/share/` 和 `/public/shares/`，编辑器、凭据注入和网盘文件桥均要求微服用户登录。

## 自动更新与审核

GitHub Actions 每日检查上游稳定版 `vX.Y.Z` Git 标签。发现新标签后，工作流检出对应提交，依次应用 `patches/` 中的适配，构建 amd64 镜像并执行容器内测试，再将镜像转存到懒猫官方仓库，生成 LPK 并提交商店审核。提交后由共享工作流记录状态。上游改动导致补丁无法应用或测试失败时，查看失败步骤并修正适配后重试。

手动执行请打开 **Actions → Update WebObsidian for LazyCat → Run workflow**。勾选 `dry-run` 可以先查看候选版本。取消勾选会执行构建和送审。工作流从组织继承 `LZC_API_TOKEN`，对应开发者需要拥有该包的协作者权限。

## 本地验证

先克隆上游，再在适配仓库中运行以下命令。将最后一行的路径替换为上游仓库路径。

```bash
python3 -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.test.cjs
./scripts/build-image.sh --local /path/to/webobsidian v0.1.1
```

本地构建仅生成候选镜像。正式打包时构建脚本会检查服务引用的懒猫官方镜像地址，避免把中转地址带进交付包。
