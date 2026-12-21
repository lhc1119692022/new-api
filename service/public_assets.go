package service

import (
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// 公共桶由主站发布流程写入，不接受用户上传，也不复用个人桶和中转目录。
const PublicAssetPath = "/api/media/public-assets"

var publicAssetID = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,79}$`)

func publicAssetDir() string {
	return common.GetEnvOrDefaultString("MEDIA_PUBLIC_ASSET_DIR", "/data/public-assets")
}

// PublicCharacter 只返回可直接使用的角色字段，不把发布清单中的运维信息传到前端。
type PublicCharacter struct {
	ID          string   `json:"id"`
	Kind        string   `json:"kind"`
	Purpose     string   `json:"purpose"`
	Name        string   `json:"name"`
	Role        string   `json:"role,omitempty"`
	Description string   `json:"description"`
	Tags        []string `json:"tags,omitempty"`
	ImageURL    string   `json:"imageUrl,omitempty"`
}

func (item PublicCharacter) visibleInLibrary() bool {
	return item.Kind == "character" && item.Purpose == "library" && publicAssetID.MatchString(item.ID) &&
		strings.TrimSpace(item.Name) != "" && strings.TrimSpace(item.Description) != ""
}

// PublicAssetURL 只为已知用途的栅格图片生成同源路径，不向调用方暴露磁盘路径。
func PublicAssetURL(group, name string) string {
	if group != "characters" && group != "drama-styles" {
		return ""
	}
	stem, ext, _ := strings.Cut(name, ".")
	if !publicAssetID.MatchString(stem) {
		return ""
	}
	switch ext {
	case "jpg", "jpeg", "png", "webp", "gif":
		return PublicAssetPath + "/" + group + "/" + name
	}
	return ""
}

// ListPublicCharacters 仅按显式清单展示，固定风格等创作支持文件不参与枚举。
func ListPublicCharacters() ([]PublicCharacter, error) {
	file, err := os.OpenInRoot(publicAssetDir(), "library.json")
	if err != nil {
		return nil, err
	}
	defer file.Close()
	const maxSize = 2 << 20
	raw, err := io.ReadAll(io.LimitReader(file, maxSize+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxSize {
		return nil, errors.New("public asset catalog exceeds size limit")
	}
	var catalog struct {
		Items []struct {
			PublicCharacter
			Cover string `json:"cover"`
		} `json:"items"`
	}
	if err := common.Unmarshal(raw, &catalog); err != nil {
		return nil, err
	}
	items := make([]PublicCharacter, 0, len(catalog.Items))
	seen := make(map[string]bool)
	for _, entry := range catalog.Items {
		if !entry.visibleInLibrary() || seen[entry.ID] {
			continue
		}
		seen[entry.ID] = true
		entry.ImageURL = PublicAssetURL("characters", entry.Cover)
		items = append(items, entry.PublicCharacter)
	}
	return items, nil
}

// OpenPublicAsset 不跟随指向桶外的链接，且以文件实际内容决定响应类型。
func OpenPublicAsset(group, name string) (*os.File, string, error) {
	if PublicAssetURL(group, name) == "" {
		return nil, "", fs.ErrNotExist
	}
	file, err := os.OpenInRoot(publicAssetDir(), path.Join(group, name))
	if err != nil {
		return nil, "", err
	}
	var header [512]byte
	n, err := file.ReadAt(header[:], 0)
	if err != nil && !errors.Is(err, io.EOF) {
		file.Close()
		return nil, "", err
	}
	mimeType, ok := normalizeSafeRasterImageMime(http.DetectContentType(header[:n]))
	if !ok {
		file.Close()
		return nil, "", fs.ErrNotExist
	}
	return file, mimeType, nil
}
