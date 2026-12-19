package model

import (
	"testing"

	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMigrateLegacyVendorMetadataRenamesSandAIAndNormalizesReferences(t *testing.T) {
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Vendor{}, &Model{}, &SystemTask{}))

	legacyVendor := Vendor{Name: "Sand.ai", Icon: "Sand.ai", Status: 1}
	require.NoError(t, db.Create(&legacyVendor).Error)
	linkedModel := Model{ModelName: "magi-2-1080p", VendorID: legacyVendor.Id, Icon: "Sand.ai", Status: 1}
	require.NoError(t, db.Create(&linkedModel).Error)
	require.NoError(t, db.Create(&Option{
		Key:   console_setting.PricingFilterOrderOption,
		Value: `{"vendors":["OpenAI","Sand.ai","Meta"]}`,
	}).Error)

	require.NoError(t, MigrateLegacyVendorMetadata())

	var migratedVendor Vendor
	require.NoError(t, db.First(&migratedVendor, legacyVendor.Id).Error)
	assert.Equal(t, "SandAI", migratedVendor.Name)
	assert.Equal(t, "SandAI", migratedVendor.Icon)

	var migratedModel Model
	require.NoError(t, db.First(&migratedModel, linkedModel.Id).Error)
	assert.Equal(t, legacyVendor.Id, migratedModel.VendorID)
	assert.Equal(t, "SandAI", migratedModel.Icon)

	var savedOption Option
	require.NoError(t, db.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&savedOption).Error)
	parsed, err := console_setting.ParsePricingFilterOrder(savedOption.Value)
	require.NoError(t, err)
	assert.Equal(t, []string{"OpenAI", "SandAI", "Meta"}, parsed.Vendors)

	require.NoError(t, MigrateLegacyVendorMetadata())
}

func TestMigrateLegacyVendorMetadataMergesDuplicateLegacySandAIVendor(t *testing.T) {
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Vendor{}, &Model{}, &SystemTask{}))

	canonicalVendor := Vendor{Name: "SandAI", Icon: "", Status: 1}
	require.NoError(t, db.Create(&canonicalVendor).Error)
	legacyVendor := Vendor{Name: "Sand.ai", Icon: "SandAI", Status: 1}
	require.NoError(t, db.Create(&legacyVendor).Error)
	linkedModel := Model{ModelName: "magi-2-1080p-按秒", VendorID: legacyVendor.Id, Status: 1}
	require.NoError(t, db.Create(&linkedModel).Error)
	require.NoError(t, db.Create(&Option{
		Key:   console_setting.PricingFilterOrderOption,
		Value: `{"vendors":["SandAI","Sand.ai","Meta"]}`,
	}).Error)

	require.NoError(t, MigrateLegacyVendorMetadata())

	var activeVendors []Vendor
	require.NoError(t, db.Find(&activeVendors).Error)
	require.Len(t, activeVendors, 1)
	assert.Equal(t, canonicalVendor.Id, activeVendors[0].Id)
	assert.Equal(t, "SandAI", activeVendors[0].Name)
	assert.Equal(t, "SandAI", activeVendors[0].Icon)

	var migratedModel Model
	require.NoError(t, db.First(&migratedModel, linkedModel.Id).Error)
	assert.Equal(t, canonicalVendor.Id, migratedModel.VendorID)

	var savedOption Option
	require.NoError(t, db.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&savedOption).Error)
	parsed, err := console_setting.ParsePricingFilterOrder(savedOption.Value)
	require.NoError(t, err)
	assert.Equal(t, []string{"SandAI", "Meta"}, parsed.Vendors)
}

func TestMigrateLegacyVendorMetadataRenamesStandaloneAlibaba(t *testing.T) {
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Vendor{}, &Model{}, &SystemTask{}))

	legacyVendor := Vendor{Name: "阿里巴巴", Icon: "", Status: 1}
	require.NoError(t, db.Create(&legacyVendor).Error)
	linkedModel := Model{ModelName: "qwen3.8-max", VendorID: legacyVendor.Id, Status: 1}
	require.NoError(t, db.Create(&linkedModel).Error)
	require.NoError(t, db.Create(&Option{
		Key:   console_setting.PricingFilterOrderOption,
		Value: `{"vendors":["OpenAI","阿里巴巴","Meta"]}`,
	}).Error)

	require.NoError(t, MigrateLegacyVendorMetadata())

	var migratedVendor Vendor
	require.NoError(t, db.First(&migratedVendor, legacyVendor.Id).Error)
	assert.Equal(t, "Alibaba", migratedVendor.Name)
	assert.Equal(t, "Qwen.Color", migratedVendor.Icon)

	var migratedModel Model
	require.NoError(t, db.First(&migratedModel, linkedModel.Id).Error)
	assert.Equal(t, legacyVendor.Id, migratedModel.VendorID)

	var savedOption Option
	require.NoError(t, db.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&savedOption).Error)
	parsed, err := console_setting.ParsePricingFilterOrder(savedOption.Value)
	require.NoError(t, err)
	assert.Equal(t, []string{"OpenAI", "Alibaba", "Meta"}, parsed.Vendors)

	require.NoError(t, MigrateLegacyVendorMetadata())
}

func TestMigrateLegacyVendorMetadataMergesAlibabaAndGoogleDuplicates(t *testing.T) {
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Vendor{}, &Model{}, &SystemTask{}))

	alibabaVendor := Vendor{Name: "Alibaba", Icon: "Qwen.Color", Status: 1}
	require.NoError(t, db.Create(&alibabaVendor).Error)
	legacyAlibabaVendor := Vendor{Name: "阿里巴巴", Icon: "Qwen.Color", Status: 1}
	require.NoError(t, db.Create(&legacyAlibabaVendor).Error)
	qwenModel := Model{ModelName: "qwen3.8-flash", VendorID: legacyAlibabaVendor.Id, Status: 1}
	require.NoError(t, db.Create(&qwenModel).Error)

	googleVendor := Vendor{Name: "Google", Icon: "Google.Color", Status: 1}
	require.NoError(t, db.Create(&googleVendor).Error)
	legacyGeminiVendor := Vendor{Name: "Gemini", Icon: "Gemini.Color", Status: 1}
	require.NoError(t, db.Create(&legacyGeminiVendor).Error)
	geminiModel := Model{ModelName: "gemini-omni-1.2-flash", VendorID: legacyGeminiVendor.Id, Icon: "Gemini.Color", Status: 1}
	require.NoError(t, db.Create(&geminiModel).Error)

	require.NoError(t, db.Create(&Option{
		Key:   console_setting.PricingFilterOrderOption,
		Value: `{"vendors":["Alibaba","Google","阿里巴巴","Gemini","Meta"]}`,
	}).Error)

	require.NoError(t, MigrateLegacyVendorMetadata())

	var activeVendors []Vendor
	require.NoError(t, db.Order("id ASC").Find(&activeVendors).Error)
	require.Len(t, activeVendors, 2)
	assert.Equal(t, alibabaVendor.Id, activeVendors[0].Id)
	assert.Equal(t, "Alibaba", activeVendors[0].Name)
	assert.Equal(t, "Qwen.Color", activeVendors[0].Icon)
	assert.Equal(t, googleVendor.Id, activeVendors[1].Id)
	assert.Equal(t, "Google", activeVendors[1].Name)
	assert.Equal(t, "Google.Color", activeVendors[1].Icon)

	var migratedQwen Model
	require.NoError(t, db.First(&migratedQwen, qwenModel.Id).Error)
	assert.Equal(t, alibabaVendor.Id, migratedQwen.VendorID)

	var migratedGemini Model
	require.NoError(t, db.First(&migratedGemini, geminiModel.Id).Error)
	assert.Equal(t, googleVendor.Id, migratedGemini.VendorID)
	assert.Equal(t, "Gemini.Color", migratedGemini.Icon)

	var savedOption Option
	require.NoError(t, db.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&savedOption).Error)
	parsed, err := console_setting.ParsePricingFilterOrder(savedOption.Value)
	require.NoError(t, err)
	assert.Equal(t, []string{"Alibaba", "Google", "Meta"}, parsed.Vendors)

	// Verify idempotency on second run.
	require.NoError(t, MigrateLegacyVendorMetadata())
	var activeVendorsAfter []Vendor
	require.NoError(t, db.Order("id ASC").Find(&activeVendorsAfter).Error)
	require.Len(t, activeVendorsAfter, 2)
}
