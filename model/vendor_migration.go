package model

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"gorm.io/gorm"
)

type legacyVendorMergeRule struct {
	canonicalName    string
	legacyLowerNames []string
	fallbackIcon     string
	legacyIconKeys   []string
}

var legacyVendorMergeRules = []legacyVendorMergeRule{
	{
		canonicalName:    "SandAI",
		legacyLowerNames: []string{"sand.ai"},
		fallbackIcon:     "SandAI",
		legacyIconKeys:   []string{"sand.ai", "sand-ai", "sand ai"},
	},
	{
		canonicalName:    "Alibaba",
		legacyLowerNames: []string{"阿里巴巴"},
		fallbackIcon:     "Qwen.Color",
		legacyIconKeys:   nil,
	},
	{
		canonicalName:    "Google",
		legacyLowerNames: []string{"gemini"},
		fallbackIcon:     "Google.Color",
		legacyIconKeys:   nil,
	},
}

func (r legacyVendorMergeRule) shouldNormalizeIcon(icon string) bool {
	if len(r.legacyIconKeys) == 0 {
		return false
	}
	trimmed := strings.TrimSpace(icon)
	lower := strings.ToLower(trimmed)
	return slices.Contains(r.legacyIconKeys, lower) || (strings.EqualFold(trimmed, r.fallbackIcon) && trimmed != r.fallbackIcon)
}

func MigrateLegacyVendorMetadata() error {
	if DB == nil {
		return errors.New("database is not initialized")
	}

	changed := false
	optionChanged := false
	now := common.GetTimestamp()

	err := DB.Transaction(func(tx *gorm.DB) error {
		legacyNameMap := make(map[string]string)

		for _, rule := range legacyVendorMergeRules {
			queryNames := make([]string, 0, len(rule.legacyLowerNames)+1)
			queryNames = append(queryNames, strings.ToLower(rule.canonicalName))
			for _, legacyLower := range rule.legacyLowerNames {
				queryNames = append(queryNames, legacyLower)
				legacyNameMap[legacyLower] = rule.canonicalName
			}

			var matchedVendors []Vendor
			if err := tx.Where("LOWER(name) IN ?", queryNames).Order("id ASC").Find(&matchedVendors).Error; err != nil {
				return fmt.Errorf("query %s vendors: %w", rule.canonicalName, err)
			}

			var canonicalVendor *Vendor
			var legacyVendors []Vendor
			for idx := range matchedVendors {
				vendor := matchedVendors[idx]
				if strings.EqualFold(strings.TrimSpace(vendor.Name), rule.canonicalName) {
					if canonicalVendor == nil {
						canonicalCopy := vendor
						canonicalVendor = &canonicalCopy
					}
					continue
				}
				legacyVendors = append(legacyVendors, vendor)
			}

			if len(legacyVendors) > 0 {
				if canonicalVendor == nil {
					primary := legacyVendors[0]
					nextIcon := strings.TrimSpace(primary.Icon)
					if nextIcon == "" || rule.shouldNormalizeIcon(nextIcon) {
						nextIcon = rule.fallbackIcon
					}
					if err := tx.Model(&Vendor{}).Where("id = ?", primary.Id).Updates(map[string]any{
						"name":         rule.canonicalName,
						"icon":         nextIcon,
						"updated_time": now,
					}).Error; err != nil {
						return fmt.Errorf("rename legacy %s vendor %d: %w", rule.canonicalName, primary.Id, err)
					}
					primary.Name = rule.canonicalName
					primary.Icon = nextIcon
					canonicalVendor = &primary
					legacyVendors = legacyVendors[1:]
					changed = true
				}

				for _, duplicate := range legacyVendors {
					if err := tx.Model(&Model{}).Where("vendor_id = ?", duplicate.Id).Updates(map[string]any{
						"vendor_id":    canonicalVendor.Id,
						"updated_time": now,
					}).Error; err != nil {
						return fmt.Errorf("reassign models from legacy %s vendor %d: %w", rule.canonicalName, duplicate.Id, err)
					}
					if err := tx.Delete(&Vendor{}, duplicate.Id).Error; err != nil {
						return fmt.Errorf("delete duplicate legacy %s vendor %d: %w", rule.canonicalName, duplicate.Id, err)
					}
					changed = true
				}
			}

			if canonicalVendor != nil {
				trimmedIcon := strings.TrimSpace(canonicalVendor.Icon)
				if trimmedIcon == "" || rule.shouldNormalizeIcon(trimmedIcon) {
					if err := tx.Model(&Vendor{}).Where("id = ?", canonicalVendor.Id).Updates(map[string]any{
						"icon":         rule.fallbackIcon,
						"updated_time": now,
					}).Error; err != nil {
						return fmt.Errorf("normalize %s vendor icon %d: %w", rule.canonicalName, canonicalVendor.Id, err)
					}
					changed = true
				}
			}

			if len(rule.legacyIconKeys) > 0 {
				vendorIconRes := tx.Model(&Vendor{}).Where("LOWER(icon) IN ?", rule.legacyIconKeys).Updates(map[string]any{
					"icon":         rule.fallbackIcon,
					"updated_time": now,
				})
				if vendorIconRes.Error != nil {
					return fmt.Errorf("normalize legacy %s vendor icons: %w", rule.canonicalName, vendorIconRes.Error)
				}
				if vendorIconRes.RowsAffected > 0 {
					changed = true
				}

				modelIconRes := tx.Model(&Model{}).Where("LOWER(icon) IN ?", rule.legacyIconKeys).Updates(map[string]any{
					"icon":         rule.fallbackIcon,
					"updated_time": now,
				})
				if modelIconRes.Error != nil {
					return fmt.Errorf("normalize legacy %s model icons: %w", rule.canonicalName, modelIconRes.Error)
				}
				if modelIconRes.RowsAffected > 0 {
					changed = true
				}
			}
		}

		var filterOrderOption Option
		optErr := tx.Where(&Option{Key: console_setting.PricingFilterOrderOption}).First(&filterOrderOption).Error
		if optErr != nil && !errors.Is(optErr, gorm.ErrRecordNotFound) {
			return fmt.Errorf("read %s: %w", console_setting.PricingFilterOrderOption, optErr)
		}
		if optErr == nil && strings.TrimSpace(filterOrderOption.Value) != "" {
			parsedOrder, parseErr := console_setting.ParsePricingFilterOrder(filterOrderOption.Value)
			if parseErr == nil && len(parsedOrder.Vendors) > 0 {
				rewrittenVendors := make([]string, 0, len(parsedOrder.Vendors))
				seenVendors := make(map[string]struct{}, len(parsedOrder.Vendors))
				orderUpdated := false
				for _, vendorName := range parsedOrder.Vendors {
					normalizedName := vendorName
					if canonical, ok := legacyNameMap[strings.ToLower(strings.TrimSpace(vendorName))]; ok {
						normalizedName = canonical
						orderUpdated = true
					}
					lowerKey := strings.ToLower(strings.TrimSpace(normalizedName))
					if _, exists := seenVendors[lowerKey]; exists {
						orderUpdated = true
						continue
					}
					seenVendors[lowerKey] = struct{}{}
					rewrittenVendors = append(rewrittenVendors, normalizedName)
				}
				if orderUpdated {
					parsedOrder.Vendors = rewrittenVendors
					encoded, marshalErr := common.Marshal(parsedOrder)
					if marshalErr != nil {
						return fmt.Errorf("encode %s: %w", console_setting.PricingFilterOrderOption, marshalErr)
					}
					if err := tx.Model(&Option{}).Where(&Option{Key: console_setting.PricingFilterOrderOption}).Update("value", string(encoded)).Error; err != nil {
						return fmt.Errorf("update %s: %w", console_setting.PricingFilterOrderOption, err)
					}
					changed = true
					optionChanged = true
				}
			}
		}

		return nil
	})
	if err != nil {
		return err
	}
	if changed {
		InvalidatePricingCache()
	}
	if optionChanged {
		BumpSyncTopic(SyncTopicOptions)
	}
	return nil
}
