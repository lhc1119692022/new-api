package model

import (
	"cmp"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/console_setting"
)

// ModelContractConflict identifies an unpublished route for an operator. This
// is not wire data: even a scoped catalog must not disclose other channels.
type ModelContractConflict struct {
	Model       string                             `json:"model"`
	ChannelID   int                                `json:"channel_id"`
	Group       string                             `json:"group"`
	Protocol    string                             `json:"protocol"`
	Target      string                             `json:"target,omitempty"`
	Reason      string                             `json:"reason"`
	ChannelName string                             `json:"channel_name,omitempty"`
	Enabled     bool                               `json:"enabled"`
	Upstream    string                             `json:"upstream,omitempty"`
	Decoder     string                             `json:"decoder,omitempty"`
	Limits      *console_setting.ModelCapabilities `json:"effective_limits,omitempty"`
	Sources     map[string]string                  `json:"limit_sources,omitempty"`
}

// Supply identity comes from a verified decoder or exact upstream mapping.
// A group-exclusive transfer may retain the source ID without changing peers.
type splitProduct struct {
	Source        string                            `json:"source"`
	Plugin        string                            `json:"plugin,omitempty"`
	GuardCode     string                            `json:"guard_code,omitempty"`
	Upstream      string                            `json:"upstream,omitempty"`
	SizeField     string                            `json:"size_field,omitempty"`
	ReferenceCost float64                           `json:"reference_cost,omitempty"`
	MinPrice1K    float64                           `json:"min_price_1k,omitempty"`
	MinPrice2K    float64                           `json:"min_price_2k,omitempty"`
	NoBackground  bool                              `json:"no_background,omitempty"`
	Reason        string                            `json:"reason"`
	Limits        console_setting.ModelCapabilities `json:"limits"`
}

// A public product may have several incompatible providers. Deployment and
// the running catalog both read the same records from the gateway defaults.
var splitProducts = func() map[string]splitProduct {
	products := make(map[string]splitProduct)
	for key, entry := range creationDefaults {
		if target, ok := strings.CutPrefix(key, "split:"); ok {
			products[target] = entry.Split
		}
	}
	return products
}()

func splitProductTarget(name string, r contractRoute) string {
	for target, product := range splitProducts {
		if product.Source != name {
			continue
		}
		if product.Plugin != "" {
			if product.Plugin == r.decoder {
				return target
			}
			continue
		}
		if r.Protocol != "openai-images" {
			continue
		}
		if product.Upstream != "" {
			if r.upstream == product.Upstream {
				return target
			}
			continue
		}
		if r.restrictedInput || (product.GuardCode != "" && slices.Contains(r.rejectCodes, product.GuardCode)) {
			return target
		}
	}
	return ""
}

func splitProductSource(name string) string { return splitProducts[name].Source }

// The 1K list is shared by the tariff and the purchase audit. No arbitrary
// custom size is assumed to belong to the cheapest band.
var transferStandardSizes = []string{"1K", "1k", "1024x1024", "1152x864", "864x1152", "1424x800", "800x1424", "1248x832", "832x1248", "1568x672"}

// TransferImageTier classifies the exact resolution sent to the provider.
func TransferImageTier(upstream, size string) string {
	for _, p := range splitProducts {
		if p.ReferenceCost <= 0 || p.Upstream != upstream {
			continue
		}
		if slices.Contains(transferStandardSizes, size) {
			return "1k"
		}
		if p.Limits.ValidImagePixels(size) || strings.EqualFold(size, "1.5k") || strings.EqualFold(size, "2k") {
			return "2k"
		}
	}
	return ""
}

// ImageSizeField is an adapter property of an exact public/upstream pair.
// A text-only policy alone says nothing about the provider's wire format.
func ImageSizeField(name, upstream string) string {
	product := splitProducts[imageProduct(name, upstream)]
	if product.Upstream == "" || product.Upstream != upstream {
		return ""
	}
	return product.SizeField
}

// imageProduct resolves the private adapter key, not a second public ID.
func imageProduct(name, upstream string) string {
	if upstream != "" {
		if target := splitProductTarget(name, contractRoute{upstream: upstream, ModelContractVariant: ModelContractVariant{Protocol: "openai-images"}}); target != "" {
			return target
		}
	}
	return name
}

// SplitProductLimits returns only public limits. Callers must never infer
// them by removing a suffix from an arbitrary model name.
func SplitProductLimits(name string, upstream ...string) (console_setting.ModelCapabilities, bool) {
	if len(upstream) > 0 {
		name = imageProduct(name, upstream[0])
	}
	product, ok := splitProducts[name]
	return product.Limits, ok
}

// A narrowed combination must never inherit an out-of-range default from its
// parent. An omitted dimension (audio-driven duration or a locked frame) has no default.
func (r *contractRoute) normalizeDefaults() {
	c := &r.Capabilities
	pick := func(value string, choices []string) string {
		if len(choices) == 0 {
			return ""
		}
		for _, choice := range choices {
			if strings.EqualFold(value, choice) {
				return choice
			}
		}
		return choices[0]
	}
	c.DefaultResolution = pick(c.DefaultResolution, c.Resolutions)
	c.DefaultAspectRatio = pick(c.DefaultAspectRatio, c.AspectRatios)
	c.DefaultQuality = pick(c.DefaultQuality, c.Qualities)
	c.DefaultOutputFormat = pick(c.DefaultOutputFormat, c.OutputFormats)
	c.DefaultBackground = pick(c.DefaultBackground, c.Backgrounds)
	c.DefaultComplexity = pick(c.DefaultComplexity, c.Complexities)
	if r.DurationSource != "" || len(c.Durations) == 0 {
		c.DefaultDuration = 0
	} else if !slices.Contains(c.Durations, c.DefaultDuration) {
		c.DefaultDuration = c.Durations[0]
	}
	if c.NativeAudio == nil || !*c.NativeAudio {
		c.DefaultAudio = nil
	} else if c.AudioRequired != nil && *c.AudioRequired {
		c.DefaultAudio = common.GetPointer(true)
	}
	if r.Protocol == "openai-images" {
		if c.MaxImages != nil && *c.MaxImages == 0 {
			r.Endpoints = slices.DeleteFunc(slices.Clone(r.Endpoints), func(endpoint string) bool {
				return endpoint == "image-edit" || endpoint == "image-edits" || endpoint == "/v1/images/edits"
			})
		}
		switch {
		case !r.hasEdit():
			c.ReferenceRoute = "always-generations"
		case !slices.Contains(r.Endpoints, "image-generation") && !slices.Contains(r.Endpoints, "/v1/images/generations"):
			c.ReferenceRoute = "always-edits"
		}
	}
}

// A route's product signature is the set of legal request combinations, not
// the sales group, help text, supplier, price, or private encoding adapter.
func productSignature(rows []contractRoute) string {
	keys := make([]string, 0, len(rows))
	for _, row := range rows {
		v := row.ModelContractVariant
		v.Group, v.Summary, v.VariantID, v.VideoProfile = "", "", "", ""
		v.Endpoints = slices.Sorted(slices.Values(v.Endpoints))
		c := &v.Capabilities
		for _, list := range []*[]string{&c.Efforts, &c.AspectRatios, &c.Resolutions, &c.Modes, &c.Qualities, &c.OutputFormats, &c.Backgrounds, &c.Complexities, &c.Voices} {
			*list = slices.Sorted(slices.Values(*list))
		}
		c.Durations = slices.Sorted(slices.Values(c.Durations))
		keys = append(keys, contractDigest(v))
	}
	slices.Sort(keys)
	return contractDigest(slices.Compact(keys))
}

// A transport can encode an image differently (native thinking vs compatible
// fields). It must not change the product's inputs, limits, framing or tiers.
func imageProductSignature(rows []contractRoute) string {
	shared := slices.Clone(rows)
	for i := range shared {
		r := &shared[i]
		r.Protocol, r.Endpoints = "", nil
		c := &r.Capabilities
		c.ReferenceRoute, c.Efforts, c.DefaultEffort = "", nil, ""
		if strings.HasPrefix(c.ImageProfile, "nano-banana-") {
			c.OutputFormats, c.Backgrounds = nil, nil
			c.DefaultOutputFormat, c.DefaultBackground = "", ""
		}
	}
	return productSignature(shared)
}

// Only compare size controls within an otherwise identical offer. A higher
// count on a tier-only route does not authorize that count at exact pixels.
func (r contractRoute) coversImageSizes(other contractRoute) bool {
	if r.Group != other.Group || r.Protocol != "openai-images" || other.Protocol != r.Protocol || r.ImageProduct != other.ImageProduct || other.priced && !r.priced {
		return false
	}
	c, d := r.Capabilities, other.Capabilities
	if d.CustomPixels != nil && *d.CustomPixels && (c.CustomPixels == nil || !*c.CustomPixels) {
		return false
	}
	if (c.CustomPixels == nil) != (d.CustomPixels == nil) {
		return false
	}
	// Never let an undeclared tier list or a competing default win by
	// iteration order. A strict subset can serve only its listed tiers.
	if (len(c.Resolutions) == 0) != (len(d.Resolutions) == 0) || len(c.Resolutions) < len(d.Resolutions) {
		return false
	}
	if len(c.Resolutions) == len(d.Resolutions) && c.DefaultResolution != d.DefaultResolution {
		return false
	}
	return !slices.ContainsFunc(d.Resolutions, func(tier string) bool { return !slices.Contains(c.Resolutions, tier) })
}

// sealContract runs once before key and price filtering. Image offers are
// scoped to a sales group; incompatible suppliers within it stay isolated.
func (p *Pricing) sealContract(doc console_setting.DocsModelOverride, inventory ...[]ChannelModelRoute) {
	type routeSpec struct {
		rows      []contractRoute
		signature string
	}
	var specs []routeSpec
	var standbys []contractRoute
	var peers []ChannelModelRoute
	if len(inventory) > 0 {
		peers = inventory[0]
	}
	enforceRoute := false
	standby := creationDefaults["standby:"+creationDefaults["image:"+p.ModelName].Standby].Split
	declared := make(map[string]bool)
	reject := func(r contractRoute, reason, target string) {
		p.contractConflicts = append(p.contractConflicts, ModelContractConflict{
			Model: p.ModelName, ChannelID: r.channelID, Group: r.Group, Protocol: r.Protocol, Target: target, Reason: reason,
		})
	}
	for _, route := range p.contractRoutes {
		rows := route.expand(doc)
		if len(rows) == 0 {
			reject(route, "inconsistent capabilities", "")
			continue
		}
		if standby.Plugin != "" && route.decoder == standby.Plugin && route.Protocol == "openai-images" {
			for _, b := range rows {
				b.Capabilities.Apply(&standby.Limits)
				standbys = append(standbys, b)
			}
			continue
		}
		source := cmp.Or(splitProductSource(p.ModelName), p.ModelName)
		target := splitProductTarget(source, rows[0])
		if source != p.ModelName && target != p.ModelName {
			reject(route, "route does not match the restricted product", "")
			continue
		}
		if target != "" && source == p.ModelName && splitProducts[target].ReferenceCost > 0 {
			if len(inventory) == 0 && peers == nil {
				for _, other := range p.contractRoutes {
					peers = append(peers, ChannelModelRoute{ChannelID: other.channelID, Status: common.ChannelStatusEnabled, Configured: true, Model: p.ModelName, Enabled: []string{other.Group}})
				}
			}
			if len(FindGroupModelsWithoutEnabledChannel([]string{route.Group}, []string{source}, route.channelID, 1, peers)) == 1 {
				for i := range rows {
					rows[i].ImageProduct = target
				}
				enforceRoute = true
				target = ""
			}
		}
		if target != "" && source == p.ModelName {
			product := splitProducts[target]
			reject(route, product.Reason, target)
			issue := &p.contractConflicts[len(p.contractConflicts)-1]
			issue.Limits, issue.Decoder, issue.Upstream = &rows[0].Capabilities, route.decoder, route.upstream
			issue.Sources = map[string]string{}
			origin := "site declaration"
			switch {
			case product.Plugin != "":
				origin = "plugin decoder"
			case product.Upstream != "":
				origin = "upstream documentation"
			case product.GuardCode != "" && slices.Contains(route.rejectCodes, product.GuardCode):
				origin = "local channel override"
			case product.GuardCode != "":
				origin = "site policy"
			}
			encoded, _ := common.Marshal(product.Limits)
			var limits map[string]common.RawMessage
			_ = common.Unmarshal(encoded, &limits)
			for key := range limits {
				issue.Sources[key] = origin
			}
			if product.GuardCode != "" {
				// Only a guarded, generation-only binding can be a private
				// fallback. An absent edits endpoint alone is not consent.
				if !rows[0].hasEdit() && slices.Contains(route.rejectCodes, product.GuardCode) {
					standbys = append(standbys, rows[0])
				}
				issue.Sources["reference_route"] = "local endpoint binding"
				issue.Sources["max_layers"] = "site policy"
				issue.Sources["sequential_generation"] = "site policy"
			}
			if product.ReferenceCost > 0 {
				issue.Sources["reference_image_price"] = "site selling policy"
				issue.Sources["mask"] = "not documented"
				issue.Sources["sequential_generation"] = "not documented"
				issue.Sources["watermark"] = "not documented"
				issue.Sources["backgrounds"] = "not documented"
				issue.Sources["previous_limits"] = "local channel override: text only and n=1"
			}
			continue
		}
		if route.Category == "text" && len(rows[0].Capabilities.Efforts) != 0 {
			declared[route.Protocol] = true
		}
		specs = append(specs, routeSpec{rows, productSignature(rows)})
	}
	// A declared lower video tier can serve only the intersection of its
	// decoder and the primary offer. Keep the primary's one public variant;
	// a first-frame decoder that drops aspect_ratio must never receive it.
	for _, spec := range specs {
		main := spec.rows[0]
		if main.Category != "video" || len(spec.rows) != 1 || main.plugin == "" {
			continue
		}
		key := creationDefaults[main.plugin+":"+main.product].Standby
		if key == "" {
			continue
		}
		for j, other := range specs {
			peer := other.rows[0]
			if peer.plugin != key || peer.Group != main.Group || peer.Protocol != main.Protocol ||
				peer.VideoProfile != main.VideoProfile || peer.upstream != main.upstream || peer.product != main.product ||
				peer.priority >= main.priority || peer.priced != main.priced || peer.NativeOnly != main.NativeOnly {
				continue
			}
			for i := range other.rows {
				r := &other.rows[i]
				wire := r.ModelContractVariant
				r.delivery = &wire
				r.price = contractDigest([]string{r.price, other.signature})
				r.ModelContractVariant = main.ModelContractVariant
			}
			specs[j].signature = spec.signature
			enforceRoute = true
		}
	}
	// Group only otherwise identical image transports. A delivery ceiling is
	// checked again per candidate and is never published as another variant.
	type peerKey struct{ group, shape string }
	peersByShape := map[peerKey][]int{}
	for i, s := range specs {
		if len(s.rows) != 1 || s.rows[0].Protocol != "openai-images" || s.rows[0].ImageProduct != "" {
			continue
		}
		r := s.rows[0]
		r.Capabilities.MaxOutputs = 0
		r.Capabilities.CustomPixels = nil
		r.Capabilities.Resolutions = nil
		r.Capabilities.DefaultResolution = ""
		key := peerKey{r.Group, productSignature([]contractRoute{r})}
		peersByShape[key] = append(peersByShape[key], i)
	}
	for _, ids := range peersByShape {
		if len(ids) < 2 {
			continue
		}
		var base *contractRoute
		ceiling := 1
		for _, id := range ids {
			r := &specs[id].rows[0]
			ceiling = max(ceiling, r.Capabilities.MaxOutputs)
			if base != nil && base.Capabilities.MaxOutputs >= r.Capabilities.MaxOutputs {
				continue
			}
			if !slices.ContainsFunc(ids, func(j int) bool { return !r.coversImageSizes(specs[j].rows[0]) }) {
				base = r
			}
		}
		if base == nil {
			continue
		}
		offer := *base
		if ceiling > max(1, offer.Capabilities.MaxOutputs) {
			// Only advertise a combination that is actually purchasable. The
			// per-route check below remains authoritative even for old clients.
			if len(offer.Capabilities.Resolutions) == 0 || slices.ContainsFunc(ids, func(j int) bool { return specs[j].rows[0].priced != offer.priced }) {
				continue
			}
			limits := make(map[string]int)
			for _, j := range ids {
				c := specs[j].rows[0].Capabilities
				count := max(1, c.MaxOutputs)
				if c.CustomPixels != nil && *c.CustomPixels {
					limits["pixels"] = max(limits["pixels"], count)
				}
				for _, tier := range c.Resolutions {
					limits[tier] = max(limits[tier], count)
				}
			}
			offer.Capabilities.MaxOutputs = ceiling
			offer.Capabilities.ImageOutputLimits = limits
		}
		signature := productSignature([]contractRoute{offer})
		for _, j := range ids {
			if specs[j].signature == signature {
				continue
			}
			r := &specs[j].rows[0]
			wire := r.ModelContractVariant
			r.delivery = &wire
			r.price = contractDigest([]string{r.price, specs[j].signature})
			r.Capabilities = offer.Capabilities
			specs[j].signature = signature
			enforceRoute = true
		}
	}
	// A default must be encodable by every peer, while an explicit switch
	// needs only one compatible route. Keep one public variant regardless of
	// iteration order, without widening another group's offer.
	for _, spec := range specs {
		r := spec.rows[0]
		if !r.rejectsWatermark || r.Capabilities.OmitDefaultWatermark {
			continue
		}
		enforceRoute = true
		var peers []int
		hasSwitch := false
		for i, other := range specs {
			peer := other.rows[0]
			if peer.Group == r.Group && peer.Protocol == r.Protocol && peer.priced == r.priced && other.signature == spec.signature {
				peers = append(peers, i)
				hasSwitch = hasSwitch || !peer.rejectsWatermark
			}
		}
		for _, i := range peers {
			for j := range specs[i].rows {
				caps := &specs[i].rows[j].Capabilities
				caps.OmitDefaultWatermark = true
				if !hasSwitch {
					caps.Watermark = common.GetPointer(false)
				}
			}
			specs[i].signature = productSignature(specs[i].rows)
		}
	}
	// Never elect a winner by map iteration, group order, or the largest quota.
	// Unrecognized disagreements require explicit operator resolution.
	type scope struct{ group, protocol string }
	pool := func(r contractRoute) scope {
		if r.Category == "image" {
			return scope{r.Group, r.Protocol}
		}
		return scope{protocol: r.Protocol}
	}
	byProtocol := make(map[scope]string)
	imageProducts := make(map[string]string)
	imageProtocols := make(map[string]string)
	crossProtocol := make(map[string]bool)
	accepted := specs[:0]
	for _, spec := range specs {
		r := spec.rows[0]
		if declared[r.Protocol] && len(r.Capabilities.Efforts) == 0 {
			reject(r, "missing reasoning declaration", "")
			continue
		}
		if r.Category == "image" {
			shared := imageProductSignature(spec.rows)
			if previous, ok := imageProducts[r.Group]; ok && previous != shared {
				shared = ""
			}
			imageProducts[r.Group] = shared
			if previous, ok := imageProtocols[r.Group]; ok && previous != r.Protocol {
				crossProtocol[r.Group] = true
			}
			imageProtocols[r.Group] = r.Protocol
		}
		key := pool(r)
		if prev, ok := byProtocol[key]; ok && prev != spec.signature {
			byProtocol[key] = ""
		} else {
			byProtocol[key] = spec.signature
		}
		accepted = append(accepted, spec)
	}
	p.contractRoutes = nil
	for _, spec := range accepted {
		first := spec.rows[0]
		if first.Category == "image" && crossProtocol[first.Group] && imageProducts[first.Group] == "" {
			reject(spec.rows[0], "different image products across public protocols", "")
			continue
		}
		if byProtocol[pool(first)] == "" {
			reject(spec.rows[0], "different capabilities for the same public protocol", "")
			continue
		}
		for _, r := range spec.rows {
			// These encoders combine framing and tier into one size. Removing
			// pixels also removes inherited framing presets, not the tiers.
			if r.UsesImageSizeTiers() {
				r.Capabilities.AspectRatios, r.Capabilities.DefaultAspectRatio = nil, ""
			}
			if r.Category == "image" {
				r.imageSpec = spec.signature
				r.imageShape = imageProducts[r.Group]
				if len(imageProducts) > 1 || r.singleOutput {
					enforceRoute = true
				}
			}
			r.VariantID = contractDigest(r.ModelContractVariant)
			if r.delivery != nil {
				r.delivery.VariantID = r.VariantID
			}
			for _, backup := range standbys {
				eligible := standby.Plugin != "" && r.upstream == standby.Upstream
				if standby.Plugin == "" {
					eligible = r.priority > backup.priority && r.hasEdit() && r.product == backup.product && r.Capabilities.ImageProfile == backup.Capabilities.ImageProfile
				}
				if eligible && r.Group == backup.Group && r.Protocol == backup.Protocol && (!r.priced || backup.priced) {
					backup.VariantID = r.VariantID
					r.standbys = append(r.standbys, backup)
					r.price = contractDigest([]any{r.price, backup.price, backup.Capabilities})
				}
			}
			p.contractRoutes = append(p.contractRoutes, r)
		}
	}
	slices.SortStableFunc(p.contractRoutes, func(a, b contractRoute) int {
		return cmp.Or(cmp.Compare(a.Group, b.Group), cmp.Compare(a.channelID, b.channelID))
	})
	for _, b := range standbys {
		if standby.Plugin == "" {
			continue
		}
		if !slices.ContainsFunc(p.contractRoutes, func(r contractRoute) bool {
			return slices.ContainsFunc(r.standbys, func(candidate contractRoute) bool {
				return b.Group == candidate.Group && b.channelID == candidate.channelID
			})
		}) {
			reject(b, "standby requires an authorized full route in the same group", "")
		}
	}
	if len(p.contractConflicts) != 0 {
		// Do not quote a rejected group as a purchasable fallback. The internal
		// index retains even a fully quarantined ID for unversioned requests.
		p.EnableGroup = slices.DeleteFunc(slices.Clone(p.EnableGroup), func(group string) bool {
			return !slices.ContainsFunc(p.contractRoutes, func(r contractRoute) bool { return r.Group == group })
		})
		p.SupportedEndpointTypes = (&ModelContract{Variants: p.contractVariants()}).Endpoints()
	}
	p.enforceContract = enforceRoute || doc.Capabilities != nil || len(doc.Variants) != 0 || splitProductSource(p.ModelName) != "" || standby.Plugin != ""
	p.sealed = true
}

func (p Pricing) contractVariants() []ModelContractVariant {
	variants := make([]ModelContractVariant, 0, len(p.contractRoutes))
	for _, r := range p.contractRoutes {
		variants = append(variants, r.ModelContractVariant)
	}
	return variants
}

// RequiresContract includes split products even after the last conflicting
// route is migrated, so an unversioned request cannot bypass its limits.
func (p Pricing) RequiresContract(protocol string) bool {
	return p.enforceContract || p.HasContractConflict(protocol)
}

// HasContractConflict is also checked for unversioned submissions so a stale
// client cannot accidentally route the full product to a restricted supplier.
func (p Pricing) HasContractConflict(protocol string) bool {
	return slices.ContainsFunc(p.contractConflicts, func(row ModelContractConflict) bool {
		return row.Protocol == protocol || protocol == "gemini" && row.Protocol == "google-images"
	})
}
