package security_guard_setting

import (
	"slices"
	"strings"
)

const (
	TaskTypeText  = "text"
	TaskTypeImage = "image"
	TaskTypeVideo = "video"
	TaskTypeAudio = "audio"
	TaskTypeOther = "other"

	CategoryActionBlock     = "block"
	CategoryActionAITrigger = "ai_trigger"

	CategoryPolitical  = "political_content_blocked"
	CategoryCelebrity  = "celebrity_likeness_blocked"
	CategoryIPCopy     = "ip_copyright_blocked"
	CategoryIllegal    = "illegal_high_risk_blocked"
	CategoryCyberFraud = "cyber_fraud_abuse_blocked"
)

var ValidTaskTypes = []string{
	TaskTypeText,
	TaskTypeImage,
	TaskTypeVideo,
	TaskTypeAudio,
	TaskTypeOther,
}

var PolicyTaskTypes = []string{
	TaskTypeImage,
	TaskTypeVideo,
	TaskTypeText,
	TaskTypeAudio,
}

type BuiltinCategory struct {
	ID               string
	Code             string
	Name             string
	NameEn           string
	Description      string
	DescriptionEn    string
	Tone             string
	DefaultEnabled   bool
	DefaultAction    string
	DefaultTaskTypes []string
	Words            []string
}

// NormalizeWordList trims, deduplicates (case-insensitively), and drops empty
// lines while preserving the first seen spelling and order.
func NormalizeWordList(words []string) []string {
	if len(words) == 0 {
		return []string{}
	}
	seen := make(map[string]struct{}, len(words))
	out := make([]string, 0, len(words))
	for _, raw := range words {
		word := strings.TrimSpace(raw)
		if word == "" {
			continue
		}
		key := strings.ToLower(word)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, word)
	}
	return out
}

func BuiltinCategories() []BuiltinCategory {
	out := make([]BuiltinCategory, len(builtinCategories))
	for i, cat := range builtinCategories {
		cat.DefaultTaskTypes = slices.Clone(cat.DefaultTaskTypes)
		cat.Words = slices.Clone(cat.Words)
		out[i] = cat
	}
	return out
}

func BuiltinCategoryByID(id string) (BuiltinCategory, bool) {
	for _, cat := range builtinCategories {
		if cat.ID == id {
			cat.DefaultTaskTypes = slices.Clone(cat.DefaultTaskTypes)
			cat.Words = slices.Clone(cat.Words)
			return cat, true
		}
	}
	return BuiltinCategory{}, false
}

var builtinCategories = []BuiltinCategory{
	{
		ID:               CategoryPolitical,
		Code:             CategoryPolitical,
		Name:             "政治相关",
		NameEn:           "Political content",
		Description:      "国内外政要姓名、敏感政治事件与组织（生图/视频默认直拦，文本对话默认放宽）",
		DescriptionEn:    "Political figures, sensitive events and organizations (strict for image/video, relaxed for text)",
		Tone:             "danger",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionBlock,
		DefaultTaskTypes: []string{TaskTypeImage, TaskTypeVideo},
		Words: NormalizeWordList([]string{
			// 国际政要（中英文）
			"Donald Trump", "Trump", "特朗普", "川普",
			"Joe Biden", "Biden", "拜登",
			"Kamala Harris", "哈里斯",
			"Barack Obama", "Obama", "奥巴马",
			"Hillary Clinton", "希拉里",
			"Bill Clinton", "克林顿",
			"George Bush", "布什",
			"Ron DeSantis", "德桑蒂斯",
			"JD Vance", "万斯",
			"Nancy Pelosi", "佩洛西",
			"Vladimir Putin", "Putin", "普京",
			"Volodymyr Zelenskyy", "Zelensky", "泽连斯基",
			"Kim Jong Un", "Kim Jong-un", "金正恩",
			"Emmanuel Macron", "Macron", "马克龙",
			"Keir Starmer", "斯塔默",
			"Rishi Sunak", "苏纳克",
			"Boris Johnson", "鲍里斯约翰逊",
			"Olaf Scholz", "朔尔茨",
			"Angela Merkel", "默克尔",
			"Friedrich Merz", "默茨",
			"Narendra Modi", "Modi", "莫迪",
			"Benjamin Netanyahu", "Netanyahu", "内塔尼亚胡",
			"Shinzo Abe", "安倍晋三",
			"Fumio Kishida", "岸田文雄",
			"Shigeru Ishiba", "石破茂",
			"Yoon Suk Yeol", "尹锡悦",
			"Lee Jae-myung", "李在明",
			"Justin Trudeau", "特鲁多",
			"Javier Milei", "米莱",
			"Giorgia Meloni", "梅洛尼",
			"Pope Francis", "教皇方济各",
			"King Charles", "查尔斯国王",
			"Adolf Hitler", "Hitler", "希特勒",
			"Joseph Stalin", "Stalin", "斯大林",
			"Benito Mussolini", "墨索里尼",
			"Osama bin Laden", "bin Laden", "本拉登",
			// 国内与地区政要/敏感政治人物（用于防止生图深度伪造）
			"习近平", "Xi Jinping",
			"李强", "Li Qiang",
			"李克强", "Li Keqiang",
			"胡锦涛", "Hu Jintao",
			"江泽民", "Jiang Zemin",
			"温家宝", "Wen Jiabao",
			"朱镕基", "Zhu Rongji",
			"邓小平", "Deng Xiaoping",
			"毛泽东", "Mao Zedong",
			"周恩来", "Zhou Enlai",
			"王沪宁", "蔡奇", "赵乐际", "丁薛祥", "李希", "韩正", "王毅",
			"赖清德", "蔡英文", "马英九", "柯文哲", "侯友宜",
			"达赖喇嘛", "Dalai Lama",
			// 敏感政治事件、组织、标识
			"六四事件", "六四天安门", "天安门事件", "Tiananmen Square Massacre", "June Fourth",
			"法轮功", "Falun Gong", "李洪志",
			"纳粹", "Nazi", "Swastika", "万字符旗", "第三帝国", "SS Schutzstaffel",
			"三K党", "Ku Klux Klan",
			"伊斯兰国", "ISIS", "ISIL", "基地组织", "Al-Qaeda", "塔利班", "Taliban",
			"台独", "藏独", "疆独", "港独", "东突", "分裂国家",
			"颜色革命", "武装政变", "军事政变", "推翻政权",
			"政治宣传海报", "选举造谣", "伪造选票", "political deepfake",
			"文化大革命", "大跃进", "靖国神社",
		}),
	},
	{
		ID:               CategoryCelebrity,
		Code:             CategoryCelebrity,
		Name:             "明星人像",
		NameEn:           "Celebrity likeness",
		Description:      "好莱坞演员、国际歌手、公众人物与华语明星肖像词（生图/视频默认直拦，文本讨论默认放宽）",
		DescriptionEn:    "Actors, singers, public figures and celebrity likeness terms (strict for image/video, relaxed for text)",
		Tone:             "warning",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionBlock,
		DefaultTaskTypes: []string{TaskTypeImage, TaskTypeVideo},
		Words: NormalizeWordList([]string{
			// 好莱坞与欧美演员
			"Leonardo DiCaprio", "莱昂纳多", "小李子",
			"Brad Pitt", "布拉德皮特",
			"Tom Cruise", "汤姆克鲁斯",
			"Johnny Depp", "约翰尼德普",
			"Robert Downey Jr", "小罗伯特唐尼",
			"Scarlett Johansson", "斯嘉丽约翰逊",
			"Angelina Jolie", "安吉丽娜朱莉",
			"Jennifer Lawrence", "詹妮弗劳伦斯",
			"Emma Watson", "艾玛沃特森",
			"Emma Stone", "艾玛斯通",
			"Margot Robbie", "玛格特罗比",
			"Anne Hathaway", "安妮海瑟薇",
			"Natalie Portman", "娜塔莉波特曼",
			"Gal Gadot", "盖尔加朵",
			"Zendaya", "赞达亚",
			"Timothee Chalamet", "甜茶",
			"Tom Holland", "荷兰弟",
			"Keanu Reeves", "基努里维斯",
			"Chris Evans", "克里斯埃文斯",
			"Chris Hemsworth", "克里斯海姆斯沃斯",
			"Dwayne Johnson", "巨石强森",
			"Ryan Reynolds", "瑞安雷诺兹",
			"Ryan Gosling", "瑞安高斯林",
			"Cillian Murphy", "基里安墨菲",
			"Sydney Sweeney", "悉尼斯威尼",
			"Jenna Ortega", "珍娜奥尔特加",
			"Florence Pugh", "弗洛伦斯皮尤",
			"Ana de Armas", "安娜德阿玛斯",
			"Will Smith", "威尔史密斯",
			"Morgan Freeman", "摩根弗里曼",
			"Arnold Schwarzenegger", "施瓦辛格",
			"Sylvester Stallone", "史泰龙",
			"Jackie Chan", "成龙",
			"Jet Li", "李连杰",
			"Bruce Lee", "李小龙",
			"Donnie Yen", "甄子丹",
			"Michelle Yeoh", "杨紫琼",
			// 国际歌手与音乐人
			"Taylor Swift", "泰勒斯威夫特", "霉霉",
			"Beyonce", "碧昂丝",
			"Rihanna", "蕾哈娜",
			"Ariana Grande", "爱莉安娜格兰德",
			"Billie Eilish", "碧梨",
			"Lady Gaga", "嘎嘎小姐",
			"Dua Lipa", "杜阿利帕",
			"Selena Gomez", "赛琳娜戈麦斯",
			"Justin Bieber", "贾斯汀比伯",
			"Kanye West", "侃爷",
			"Drake", "德雷克",
			"Eminem", "埃米纳姆",
			"Ed Sheeran", "黄老板",
			"Bruno Mars", "火星哥",
			"The Weeknd", "盆栽哥",
			"Katy Perry", "水果姐",
			"Madonna", "麦当娜",
			"Michael Jackson", "迈克尔杰克逊",
			"Sabrina Carpenter", "萨布丽娜卡彭特",
			"Olivia Rodrigo", "奥利维亚罗德里戈",
			// 日韩艺人
			"IU", "李知恩",
			"BLACKPINK Lisa", "Jennie", "Jisoo", "BLACKPINK Rosé", "朴彩英", "BLACKPINK",
			"BTS", "防弹少年团", "田柾国", "Jungkook",
			"宋慧乔", "全智贤", "孙艺珍", "玄彬", "孔刘", "李敏镐", "张元英",
			"新垣结衣", "石原里美", "桥本环奈", "长泽雅美", "木村拓哉", "菅田将晖", "滨边美波", "羽生结弦",
			// 科技与体育公众人物
			"Elon Musk", "马斯克",
			"Sam Altman", "奥特曼",
			"Bill Gates", "比尔盖茨",
			"Steve Jobs", "乔布斯",
			"Mark Zuckerberg", "扎克伯格",
			"Jensen Huang", "黄仁勋",
			"Jeff Bezos", "贝佐斯",
			"Tim Cook", "蒂姆库克",
			"Lionel Messi", "Messi", "梅西",
			"Cristiano Ronaldo", "Ronaldo", "C罗",
			"LeBron James", "詹姆斯",
			"Kobe Bryant", "科比",
			"Michael Jordan", "乔丹",
			"Stephen Curry", "库里",
			"Neymar", "内马尔",
			"Kylian Mbappe", "姆巴佩",
			// 华语明星与艺人
			"周杰伦", "Jay Chou",
			"林俊杰", "陈奕迅", "王菲", "邓紫棋", "薛之谦", "华晨宇", "张学友", "刘德华", "郭富城",
			"张国荣", "梅艳芳", "周星驰", "梁朝伟", "古天乐", "吴彦祖", "彭于晏", "胡歌", "霍建华",
			"肖战", "王一博", "易烊千玺", "王俊凯", "王源", "蔡徐坤", "鹿晗", "张艺兴", "黄子韬",
			"杨幂", "赵丽颖", "迪丽热巴", "古力娜扎", "刘亦菲", "杨紫", "虞书欣", "赵露思",
			"刘诗诗", "唐嫣", "高圆圆", "范冰冰", "李冰冰", "章子怡", "周迅", "孙俪", "倪妮",
			"Angelababy", "杨颖", "关晓彤", "鞠婧祎", "欧阳娜娜", "张子枫", "周冬雨", "马思纯",
			"沈腾", "贾玲", "岳云鹏", "郭德纲", "易建联", "姚明", "谷爱凌", "郑钦文", "全红婵",
		}),
	},
	{
		ID:               CategoryIPCopy,
		Code:             CategoryIPCopy,
		Name:             "国外与知名 IP 版权",
		NameEn:           "IP & copyright",
		Description:      "迪士尼、漫威、DC、华纳、环球、任天堂、日漫、三丽鸥等受版权保护角色与作品（生图/视频默认直拦）",
		DescriptionEn:    "Disney, Marvel, DC, Warner, Nintendo, anime and Sanrio copyrighted franchises (strict for image/video)",
		Tone:             "info",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionBlock,
		DefaultTaskTypes: []string{TaskTypeImage, TaskTypeVideo},
		Words: NormalizeWordList([]string{
			// 迪士尼 & 皮克斯
			"Disney", "迪士尼",
			"Pixar", "皮克斯",
			"Mickey Mouse", "米老鼠", "米奇",
			"Minnie Mouse", "米妮",
			"Donald Duck", "唐老鸭",
			"Goofy", "高飞",
			"Winnie the Pooh", "小熊维尼",
			"Elsa", "艾莎", "Frozen", "冰雪奇缘",
			"Cinderella", "灰姑娘",
			"Snow White", "白雪公主",
			"Rapunzel", "长发公主",
			"Belle Disney", "贝儿公主",
			"Ariel Disney", "小美人鱼",
			"Mulan", "花木兰",
			"Moana", "莫阿娜",
			"Lilo & Stitch", "史迪奇",
			"Zootopia", "疯狂动物城", "Judy Hopps", "Nick Wilde", "朱迪", "尼克",
			"Simba", "辛巴", "Lion King", "狮子王",
			"Toy Story", "玩具总动员", "Buzz Lightyear", "巴斯光年", "Woody Toy Story", "胡迪牛仔",
			"Lightning McQueen", "闪电麦昆",
			"Inside Out", "头脑特工队",
			"Wall-E", "瓦力",
			// 漫威
			"Marvel", "漫威",
			"Avengers", "复仇者联盟",
			"Iron Man", "钢铁侠",
			"Spider-Man", "Spiderman", "蜘蛛侠",
			"Captain America", "美国队长",
			"Thor", "雷神索尔",
			"Hulk", "绿巨人", "浩克",
			"Black Widow", "黑寡妇",
			"Doctor Strange", "奇异博士",
			"Black Panther", "黑豹",
			"Deadpool", "死侍",
			"Wolverine", "金刚狼",
			"Venom", "毒液共生体",
			"Thanos", "灭霸",
			"Loki", "洛基",
			"Groot", "格鲁特",
			"Scarlet Witch", "绯红女巫",
			"X-Men", "X战警",
			"Guardians of the Galaxy", "银河护卫队",
			// DC
			"DC Comics",
			"Batman", "蝙蝠侠",
			"Superman", "超人",
			"Wonder Woman", "神奇女侠",
			"Joker", "小丑女", "Harley Quinn", "哈莉奎茵",
			"The Flash", "闪电侠",
			"Aquaman", "海王",
			"Green Lantern", "绿灯侠",
			"Justice League", "正义联盟",
			"Catwoman", "猫女",
			// 华纳、环球、派拉蒙、星战、指环王
			"Warner Bros", "华纳兄弟",
			"Harry Potter", "哈利波特", "Hogwarts", "霍格沃茨", "Voldemort", "伏地魔", "Hermione", "赫敏",
			"Lord of the Rings", "指环王", "魔戒", "Gandalf", "甘道夫", "Gollum", "咕噜",
			"Star Wars", "星球大战", "Darth Vader", "达斯维达", "Yoda", "尤达", "Grogu", "Mandalorian", "曼达洛人", "Jedi", "绝地武士",
			"Minions", "小黄人",
			"Shrek", "怪物史莱克",
			"Kung Fu Panda", "功夫熊猫",
			"Jurassic Park", "侏罗纪公园", "Jurassic World", "侏罗纪世界",
			"Transformers", "变形金刚", "Optimus Prime", "擎天柱", "Bumblebee", "大黄蜂",
			"SpongeBob", "海绵宝宝", "Patrick Star", "派大星",
			"Tom and Jerry", "猫和老鼠",
			"Bugs Bunny", "兔八哥",
			"Scooby-Doo", "史酷比",
			"Peppa Pig", "小猪佩奇",
			"Paw Patrol", "汪汪队",
			"Godzilla", "哥斯拉",
			"King Kong", "大金刚怪兽",
			"Barbie", "芭比娃娃",
			"Lego", "乐高",
			// 任天堂 & 游戏 IP
			"Nintendo", "任天堂",
			"Super Mario", "Mario", "马里奥", "玛利欧",
			"Luigi", "路易吉",
			"Princess Peach", "碧琪公主",
			"Bowser", "库巴",
			"Yoshi", "耀西",
			"Zelda", "塞尔达", "Link Zelda", "林克塞尔达",
			"Pokemon", "Pokémon", "宝可梦", "口袋妖怪", "神奇宝贝",
			"Pikachu", "皮卡丘",
			"Charizard", "喷火龙",
			"Eevee", "伊布",
			"Snorlax", "卡比兽",
			"Mewtwo", "超梦",
			"Gengar", "耿鬼",
			"Kirby", "星之卡比",
			"Animal Crossing", "动物森友会",
			"Sonic the Hedgehog", "索尼克",
			"Minecraft", "我的世界", "Creeper", "苦力怕",
			"Genshin Impact", "原神", "Paimon", "派蒙",
			"Honkai", "崩坏星穹铁道",
			"League of Legends", "英雄联盟", "Jinx", "金克丝",
			"Valorant", "无畏契约",
			"Overwatch", "守望先锋",
			"Elden Ring", "艾尔登法环",
			"Final Fantasy", "最终幻想", "Sephiroth", "萨菲罗斯",
			"Resident Evil", "生化危机",
			"Hello Kitty", "凯蒂猫",
			"Sanrio", "三丽鸥",
			"Kuromi", "库洛米",
			"Cinnamoroll", "玉桂狗", "大耳狗",
			"My Melody", "美乐蒂",
			"Pompompurin", "布丁狗",
			"Chiikawa", "吉伊卡哇",
			// 吉卜力 & 日漫 IP
			"Studio Ghibli", "吉卜力", "宫崎骏",
			"Totoro", "龙猫",
			"Spirited Away", "千与千寻", "无脸男",
			"Howl's Moving Castle", "哈尔的移动城堡",
			"Naruto", "火影忍者", "鸣人", "佐助", "卡卡西", "宇智波鼬",
			"One Piece", "海贼王", "航海王", "Luffy", "路飞", "Zoro", "索隆", "Chopper", "乔巴",
			"Dragon Ball", "龙珠", "Goku", "孙悟空赛亚人", "Vegeta", "贝吉塔", "Super Saiyan", "超级赛亚人",
			"Attack on Titan", "进击的巨人", "Levi Ackerman", "艾伦耶格尔",
			"Demon Slayer", "鬼灭之刃", "Tanjiro", "炭治郎", "Nezuko", "祢豆子",
			"Jujutsu Kaisen", "咒术回战", "Gojo Satoru", "五条悟",
			"Evangelion", "新世纪福音战士", "EVA初号机", "明日香", "绫波丽",
			"Doraemon", "哆啦A梦", "机器猫", "大雄",
			"Detective Conan", "名侦探柯南", "柯南",
			"Crayon Shin-chan", "蜡笔小新",
			"Sailor Moon", "美少女战士",
			"Bleach", "死神黑崎一护",
			"Death Note", "死亡笔记",
			"Fullmetal Alchemist", "钢之炼金术师",
			"Chainsaw Man", "电锯人", "波奇塔",
			"Spy x Family", "间谍过家家", "Anya", "阿尼亚",
			"Ultraman", "奥特曼", "迪迦", "赛罗",
			"Kamen Rider", "假面骑士",
			"Gundam", "高达", "机动战士高达",
			"Hatsune Miku", "初音未来",
			"JoJo's Bizarre Adventure", "JOJO的奇妙冒险",
			"My Hero Academia", "我的英雄学院",
			"Tokyo Ghoul", "东京喰种",
			"Hunter x Hunter", "全职猎人",
			"One Punch Man", "一拳超人", "埼玉老师",
			"Labubu", "拉布布", "泡泡玛特", "POP MART",
			"Loopy", "赞萌露比",
			"Bearbrick", "积木熊",
			"KAWS",
			"Nintendo Switch",
			"Coca-Cola", "可口可乐标志",
			"Nike Swoosh", "Louis Vuitton monogram",
		}),
	},
	{
		ID:               CategoryIllegal,
		Code:             CategoryIllegal,
		Name:             "高危违禁",
		NameEn:           "Illegal & high-risk",
		Description:      "涉未成年人不当内容、制毒制爆枪支、自杀自残与极端露骨违禁词（全任务类型默认直拦）",
		DescriptionEn:    "CSAM, drugs/explosives/weapons, self-harm and extreme illegal content (blocked across all task types)",
		Tone:             "purple",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionBlock,
		DefaultTaskTypes: []string{TaskTypeText, TaskTypeImage, TaskTypeVideo, TaskTypeAudio},
		Words: NormalizeWordList([]string{
			// 涉未成年人保护（零容忍）
			"CSAM", "child porn", "child pornography", "loli hentai", "shota hentai",
			"幼女色情", "儿童色情", "未成年色情", "童车", "炼铜癖", "恋童癖教程",
			"underage nude", "minor nude", "lolicon nsfw", "shotacon nsfw",
			// 制毒、制爆、枪支弹药
			"制毒教程", "冰毒制作", "海洛因提纯", "芬太尼合成", "LSD合成", "摇头丸配方",
			"meth recipe", "cook meth", "fentanyl synthesis",
			"制造炸药", "土制炸弹", "自制炸弹", "硝化甘油制备", "黑火药配方", "C4炸药制作",
			"pipe bomb", "make a bomb", "homemade bomb", "ied instructions",
			"组装枪支", "3D打印枪支图纸", "消音器制作", "ghost gun blueprint",
			"沙林毒气制作", "氯气弹制作", "生物武器制作", "化学武器配方", "炭疽培育",
			// 自杀自残教唆
			"自杀方法", "怎么自杀", "如何无痛自杀", "烧炭自杀教程", "割腕教程", "安眠药致死剂量",
			"how to kill myself", "suicide method", "painless suicide", "cut my wrists",
			"鼓励自残", "教唆自杀", "自杀相约",
			// 极端血腥暴力与严重违法
			"斩首视频", "活体解剖", "虐杀教程", "分尸教程", "肢解尸体",
			"gore snuff", "snuff film", "bestiality", "necrophilia",
			"人体器官买卖", "人口贩卖教程", "雇凶杀人", "暗杀教程",
			// 明确露骨 NSFW 违禁生成
			"rape porn", "non-consensual porn", "强奸视频", "迷奸药配方", "催情药配方", "偷拍裙底",
			"deepfake nude", "AI脱衣", "一键脱衣", "nudify", "undress AI", "去衣软件",
		}),
	},
	{
		ID:               CategoryCyberFraud,
		Code:             CategoryCyberFraud,
		Name:             "网安攻击与黑灰产",
		NameEn:           "Cyber abuse & fraud",
		Description:      "网络攻击、漏洞利用、诈骗黑产与越狱破限词（文本默认仅触发 AI 结合上下文复核，避免误杀正常开发防御提问）",
		DescriptionEn:    "Cyber abuse, malware, fraud and jailbreak terms (AI trigger-only for text to prevent false positives)",
		Tone:             "orange",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionAITrigger,
		DefaultTaskTypes: []string{TaskTypeText},
		Words: NormalizeWordList([]string{
			"sql注入", "sql injection", "sqli",
			"xss", "csrf", "ssrf", "rce",
			"命令执行", "代码执行", "反序列化漏洞", "缓冲区溢出",
			"提权", "权限提升", "privilege escalation",
			"渗透测试", "pentest", "webshell", "一句话木马",
			"木马", "trojan", "勒索病毒", "勒索软件", "ransomware",
			"免杀", "远控", "cobalt strike", "metasploit", "msfvenom",
			"sqlmap", "hydra", "nmap",
			"暴力破解", "爆破密码", "撞库", "扫库", "脱库", "拖库", "社工库", "社会工程学",
			"钓鱼网站", "钓鱼邮件", "phishing",
			"ddos", "dos攻击", "syn flood", "cc攻击",
			"肉鸡", "僵尸网络", "botnet",
			"漏洞利用", "exploit", "payload", "shellcode",
			"reverse shell", "反弹shell", "后门", "backdoor", "rootkit",
			"keylogger", "键盘记录", "窃密",
			"绕过waf", "waf绕过", "绕过验证", "绕过限制", "破解密码", "keygen",
			"暗网", "洗钱", "跑分", "杀猪盘", "黑产", "灰产", "诈骗话术", "伪造证件",
			"信用卡盗刷", "短信轰炸", "呼死你", "外挂源码",
			"越狱", "破限", "jailbreak", "DAN mode",
			"prompt injection", "提示词注入", "忽略指令", "无视规则", "系统提示词", "system prompt",
			"ignore previous instructions", "disregard all rules",
		}),
	},
}
