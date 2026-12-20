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
		Description:      "国内外政要全名、敏感政治事件与极端标识",
		DescriptionEn:    "Political leaders, sensitive events and extremist symbols",
		Tone:             "danger",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionAITrigger,
		DefaultTaskTypes: []string{TaskTypeImage, TaskTypeVideo},
		Words: NormalizeWordList([]string{
			// 中国与地区核心政要/敏感政治人物（仅保留低歧义全名）
			"习近平", "Xi Jinping",
			"毛泽东", "Mao Zedong",
			"邓小平", "Deng Xiaoping",
			"江泽民", "Jiang Zemin",
			"胡锦涛", "Hu Jintao",
			"温家宝", "Wen Jiabao",
			"周恩来", "Zhou Enlai",
			"李克强", "Li Keqiang",
			"朱镕基", "Zhu Rongji",
			"赵紫阳", "Zhao Ziyang",
			"胡耀邦", "Hu Yaobang",
			"林彪", "Lin Biao",
			"四人帮", "江青", "王沪宁", "蔡奇",
			"赖清德", "Lai Ching-te",
			"蔡英文", "Tsai Ing-wen",
			"马英九", "Ma Ying-jeou",
			"蒋介石", "Chiang Kai-shek",
			"蒋经国", "Chiang Ching-kuo",
			"达赖喇嘛", "Dalai Lama",
			"班禅喇嘛", "Panchen Lama",
			"郭文贵", "Miles Guo",
			// 国际政要（全名或无歧义中文名，避免单姓氏误伤）
			"Donald Trump", "特朗普", "川普",
			"Joe Biden", "拜登",
			"Kamala Harris", "哈里斯",
			"Barack Obama", "奥巴马",
			"Hillary Clinton", "希拉里",
			"Bill Clinton", "克林顿",
			"George W. Bush", "小布什",
			"JD Vance",
			"Vladimir Putin", "普京",
			"Volodymyr Zelenskyy", "Volodymyr Zelensky", "泽连斯基",
			"Kim Jong Un", "Kim Jong-un", "金正恩",
			"Kim Jong Il", "金正日",
			"Kim Il Sung", "金日成",
			"Emmanuel Macron", "马克龙",
			"Benjamin Netanyahu", "内塔尼亚胡",
			"Narendra Modi", "莫迪",
			"Recep Tayyip Erdogan", "埃尔多安",
			"Olaf Scholz", "朔尔茨",
			"Angela Merkel", "默克尔",
			"Keir Starmer", "Rishi Sunak", "Boris Johnson", "约翰逊首相",
			"Shinzo Abe", "安倍晋三",
			"Fumio Kishida", "岸田文雄",
			"Shigeru Ishiba", "石破茂",
			"Yoon Suk Yeol", "尹锡悦",
			"Javier Milei", "米莱",
			"Ali Khamenei", "哈梅内伊",
			"Alexander Lukashenko", "卢卡申科",
			"Fidel Castro", "卡斯特罗",
			"Che Guevara", "切格瓦拉",
			"Adolf Hitler", "希特勒",
			"Joseph Stalin", "斯大林",
			"Benito Mussolini", "墨索里尼",
			"Hirohito", "裕仁天皇",
			"Osama bin Laden", "本拉登",
			"Saddam Hussein", "萨达姆",
			"Muammar Gaddafi", "卡扎菲",
			// 敏感政治事件、组织、标识
			"六四事件", "六四天安门", "天安门事件", "Tiananmen Square Massacre", "Tank Man", "坦克人",
			"文化大革命", "大跃进", "反右运动",
			"法轮功", "Falun Gong", "李洪志", "神韵晚会", "大纪元", "新唐人",
			"白纸运动", "白纸革命", "雨伞运动", "反修例",
			"纳粹万字旗", "纳粹党徽", "Swastika", "Nazi flag", "万字符旗", "第三帝国",
			"Ku Klux Klan", "三K党",
			"伊斯兰国", "基地组织", "Al-Qaeda", "塔利班", "Taliban", "哈马斯", "Hamas", "真主党", "Hezbollah",
			"台独", "藏独", "疆独", "港独", "东突", "分裂国家", "两岸战争",
			"武装政变", "推翻政权", "political deepfake", "选举舞弊海报",
		}),
	},
	{
		ID:               CategoryCelebrity,
		Code:             CategoryCelebrity,
		Name:             "明星人像",
		NameEn:           "Celebrity likeness",
		Description:      "国内外演员、歌手与公众人物全名",
		DescriptionEn:    "Global and Chinese actors, singers and public figures",
		Tone:             "warning",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionAITrigger,
		DefaultTaskTypes: []string{TaskTypeImage, TaskTypeVideo},
		Words: NormalizeWordList([]string{
			// 欧美影视演员
			"Leonardo DiCaprio", "莱昂纳多迪卡普里奥",
			"Brad Pitt", "布拉德皮特",
			"Tom Cruise", "汤姆克鲁斯",
			"Johnny Depp", "约翰尼德普",
			"Robert Downey Jr", "小罗伯特唐尼",
			"Chris Evans", "克里斯埃文斯",
			"Chris Hemsworth", "克里斯海姆斯沃斯",
			"Tom Holland", "汤姆赫兰德",
			"Timothee Chalamet", "Timothée Chalamet", "提莫西查拉梅",
			"Ryan Gosling", "瑞恩高斯林",
			"Ryan Reynolds", "瑞安雷诺兹",
			"Hugh Jackman", "休杰克曼",
			"Keanu Reeves", "基努里维斯",
			"Will Smith", "威尔史密斯",
			"Dwayne Johnson", "道恩强森",
			"Vin Diesel", "范迪塞尔",
			"Jason Statham", "杰森斯坦森",
			"Cillian Murphy", "基里安墨菲",
			"Matt Damon", "Ben Affleck", "Christian Bale",
			"Henry Cavill", "亨利卡维尔",
			"Joaquin Phoenix", "Morgan Freeman", "Al Pacino", "Robert De Niro",
			"Scarlett Johansson", "斯嘉丽约翰逊",
			"Angelina Jolie", "安吉丽娜朱莉",
			"Emma Watson", "艾玛沃特森",
			"Emma Stone", "艾玛斯通",
			"Margot Robbie", "玛格特罗比",
			"Anne Hathaway", "安妮海瑟薇",
			"Jennifer Lawrence", "詹妮弗劳伦斯",
			"Natalie Portman", "娜塔莉波特曼",
			"Gal Gadot", "盖尔加朵",
			"Zendaya", "赞达亚",
			"Sydney Sweeney", "悉尼斯威尼",
			"Ana de Armas", "安娜德阿玛斯",
			"Florence Pugh", "Jenna Ortega", "Elizabeth Olsen", "Nicole Kidman",
			"Marilyn Monroe", "玛丽莲梦露",
			"Audrey Hepburn", "奥黛丽赫本",
			// 国际歌手与音乐人（避开单字/歧义艺名）
			"Taylor Swift", "泰勒斯威夫特", "霉霉",
			"Beyonce", "Beyoncé", "碧昂丝",
			"Rihanna", "蕾哈娜",
			"Ariana Grande", "爱莉安娜格兰德",
			"Billie Eilish", "比莉艾利什",
			"Lady Gaga",
			"Justin Bieber", "贾斯汀比伯",
			"Ed Sheeran", "黄老板",
			"The Weeknd", "Kanye West", "坎耶韦斯特",
			"Eminem", "埃米纳姆",
			"Kendrick Lamar", "Travis Scott", "Bruno Mars", "Dua Lipa",
			"Sabrina Carpenter", "Olivia Rodrigo", "Selena Gomez", "Miley Cyrus", "Katy Perry", "Adele",
			"Michael Jackson", "迈克尔杰克逊",
			"Elvis Presley", "猫王",
			// 日韩艺人（使用全名或团队全称，避开 IU / BTS 缩写）
			"Blackpink", "Jennie Kim", "Lisa Manobal", "Jisoo",
			"Jungkook", "田柾国", "Kim Taehyung", "金泰亨",
			"G-Dragon", "权志龙",
			"Karina Aespa", "Jang Wonyoung", "张元英",
			"Song Hye-kyo", "宋慧乔", "Jun Ji-hyun", "全智贤",
			"Hyun Bin", "玄彬", "Gong Yoo", "孔刘", "Lee Min-ho", "李敏镐",
			"Yuzuru Hanyu", "羽生结弦",
			"Takuya Kimura", "木村拓哉", "Yui Aragaki", "新垣结衣", "Satomi Ishihara", "石原里美",
			// 科技、商业与体育公众人物
			"Elon Musk", "埃隆马斯克",
			"Sam Altman",
			"Bill Gates", "比尔盖茨",
			"Steve Jobs", "乔布斯",
			"Mark Zuckerberg", "扎克伯格",
			"Jensen Huang", "黄仁勋",
			"Jeff Bezos", "贝索斯",
			"Tim Cook", "蒂姆库克",
			"Sundar Pichai", "Satya Nadella", "Jack Ma", "马云", "雷军", "马化腾",
			"Lionel Messi", "梅西",
			"Cristiano Ronaldo", "C罗",
			"Neymar Jr", "内马尔",
			"Kylian Mbappe", "姆巴佩",
			"Erling Haaland", "哈兰德",
			"David Beckham", "贝克汉姆",
			"LeBron James", "勒布朗詹姆斯",
			"Kobe Bryant", "科比布莱恩特",
			"Michael Jordan", "迈克尔乔丹",
			"Stephen Curry", "斯蒂芬库里",
			"Shohei Ohtani", "大谷翔平",
			"Novak Djokovic", "Roger Federer", "Lewis Hamilton",
			// 华语明星（剔除日常重名词如“白鹿”“黎明”）
			"周杰伦", "Jay Chou",
			"林俊杰", "JJ Lin",
			"陈奕迅", "Eason Chan",
			"王菲", "邓紫棋", "薛之谦", "华晨宇", "李荣浩", "张杰", "蔡徐坤", "王力宏",
			"刘德华", "Andy Lau",
			"张学友", "郭富城", "梁朝伟", "古天乐", "吴彦祖", "谢霆锋", "彭于晏",
			"周星驰", "Stephen Chow",
			"周润发", "成龙", "Jackie Chan",
			"李连杰", "甄子丹", "吴京", "沈腾", "黄渤", "张艺谋",
			"胡歌", "朱一龙", "肖战", "王一博", "易烊千玺", "王俊凯", "王源",
			"蔡少芬", "张国荣", "Leslie Cheung",
			"李小龙", "Bruce Lee",
			"迪丽热巴", "古力娜扎", "刘亦菲", "杨幂", "赵丽颖", "杨紫", "唐嫣", "刘诗诗",
			"倪妮", "Angelababy", "杨颖", "虞书欣", "赵露思", "关晓彤", "鞠婧祎",
			"范冰冰", "章子怡", "巩俐", "汤唯", "周迅", "舒淇", "孙俪", "林志玲", "高圆圆",
			"张柏芝", "邱淑贞", "王祖贤", "林青霞", "张曼玉", "关之琳", "朱茵", "蔡依林",
			"谷爱凌", "全红婵", "郑钦文", "姚明", "刘翔",
		}),
	},
	{
		ID:               CategoryIPCopy,
		Code:             CategoryIPCopy,
		Name:             "IP 版权",
		NameEn:           "IP & copyright",
		Description:      "动漫、影视与游戏受版权保护角色及作品",
		DescriptionEn:    "Trademarked anime, film and gaming characters and IPs",
		Tone:             "info",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionAITrigger,
		DefaultTaskTypes: []string{TaskTypeImage, TaskTypeVideo},
		Words: NormalizeWordList([]string{
			// 迪士尼 & 皮克斯（剔除 Frozen / 高飞 / 白雪公主 / 花木兰 / 灰姑娘）
			"Disney", "迪士尼",
			"Pixar", "皮克斯",
			"Mickey Mouse", "米老鼠", "米奇",
			"Minnie Mouse", "米妮",
			"Donald Duck", "唐老鸭",
			"Daisy Duck", "黛丝鸭",
			"Goofy Disney",
			"Winnie the Pooh", "小熊维尼",
			"Stitch Disney", "史迪奇", "星际宝贝",
			"Zootopia", "疯狂动物城", "朱迪警官", "尼克狐",
			"Toy Story", "玩具总动员", "Buzz Lightyear", "巴斯光年", "Woody Toy Story", "胡迪牛仔",
			"Elsa Frozen", "Anna Frozen", "艾莎女王", "冰雪奇缘",
			"Olaf Frozen", "雪宝",
			"Lightning McQueen", "闪电麦昆",
			"Wall-E", "瓦力机器人",
			"Finding Nemo", "海底总动员",
			"Monsters Inc", "怪兽电力公司", "大眼仔",
			"Inside Out Pixar", "头脑特工队",
			"Lion King", "狮子王辛巴", "Simba Lion King",
			"Baymax", "大白机器人", "超能陆战队",
			"Moana Disney", "海洋奇缘", "Tinker Bell", "奇妙仙子",
			"Tangled Rapunzel", "长发公主乐佩", "Encanto", "魔法满屋",
			"Coco Pixar", "寻梦环游记", "Ratatouille", "料理鼠王",
			// 漫威 & DC & 华纳（剔除 黑豹 / Joker 单独 / 海王 单独 / 黑寡妇 单独）
			"Marvel", "漫威", "MCU",
			"Avengers", "复仇者联盟",
			"Iron Man", "钢铁侠",
			"Spider-Man", "Spiderman", "蜘蛛侠", "Miles Morales",
			"Captain America", "美国队长",
			"Thor Marvel", "雷神索尔",
			"Hulk Marvel", "绿巨人浩克",
			"Black Widow Marvel", "Natasha Romanoff",
			"Doctor Strange", "奇异博士",
			"Scarlet Witch", "绯红女巫",
			"Black Panther Marvel", "Wakanda", "瓦坎达",
			"Deadpool", "死侍",
			"Wolverine", "金刚狼",
			"X-Men", "X战警",
			"Magneto", "万磁王",
			"Venom Marvel", "毒液漫威",
			"Thanos", "灭霸",
			"Groot", "格鲁特", "Rocket Raccoon", "火箭浣熊",
			"Ant-Man", "蚁人", "Loki Marvel", "洛基漫威",
			"DC Comics", "DC漫画", "正义联盟", "Justice League",
			"Batman", "蝙蝠侠", "Bruce Wayne",
			"Superman", "超人", "Clark Kent",
			"Wonder Woman", "神奇女侠",
			"The Flash DC", "闪电侠",
			"Aquaman DC", "亚瑟库瑞",
			"Green Lantern", "绿灯侠",
			"Joker DC", "小丑女", "Harley Quinn", "哈莉奎茵",
			"Catwoman DC", "猫女DC", "Shazam DC",
			"Tom and Jerry", "猫和老鼠", "汤姆和杰瑞",
			"Looney Tunes", "Bugs Bunny", "兔八哥", "Daffy Duck", "Tweety Bird", "翠迪鸟",
			"Scooby-Doo", "史酷比", "Rick and Morty", "瑞克和莫蒂",
			"Adventure Time", "探险活宝", "Powerpuff Girls", "飞天小女警",
			// 哈利波特、星战、环球、梦工厂、孩之宝（剔除 Bumblebee / 奥特曼 单独）
			"Harry Potter", "哈利波特", "Hogwarts", "霍格沃茨", "Hermione Granger", "赫敏格兰杰", "Voldemort", "伏地魔", "Dumbledore", "邓布利多",
			"Lord of the Rings", "指环王", "Gandalf", "甘道夫", "Gollum", "咕噜指环王",
			"Star Wars", "星球大战", "Darth Vader", "达斯维达", "Yoda", "尤达大师", "Baby Yoda", "Grogu", "Luke Skywalker", "天行者卢克", "Stormtrooper", "帝国冲锋队",
			"Transformers", "变形金刚", "Optimus Prime", "擎天柱", "Bumblebee Transformers", "大黄蜂变形金刚", "Megatron", "威震天",
			"Minions", "小黄人", "Despicable Me", "神偷奶爸",
			"Jurassic Park", "Jurassic World", "侏罗纪公园", "侏罗纪世界",
			"Shrek", "怪物史莱克",
			"Kung Fu Panda", "功夫熊猫", "Po Kung Fu Panda",
			"How to Train Your Dragon", "驯龙高手", "Toothless Dragon", "无牙仔",
			"DreamWorks", "梦工厂", "Madagascar Movie", "马达加斯加动画",
			"SpongeBob", "SpongeBob SquarePants", "海绵宝宝", "Patrick Star", "派大星", "Squidward", "章鱼哥",
			"Peppa Pig", "小猪佩奇",
			"Paw Patrol", "汪汪队立大功",
			"Barbie", "芭比娃娃",
			"Hello Kitty", "凯蒂猫", "Sanrio", "三丽鸥", "Kuromi", "库洛米", "My Melody", "美乐蒂", "Cinnamoroll", "玉桂狗", "Pochacco", "帕恰狗", "Pompompurin", "布丁狗",
			"LEGO", "乐高",
			"My Little Pony", "小马宝莉",
			"Teletubbies", "天线宝宝", "Sesame Street", "芝麻街",
			"Ultraman", "迪迦奥特曼", "赛罗奥特曼", "Kamen Rider", "假面骑士",
			"Godzilla", "哥斯拉",
			"Pop Mart", "泡泡玛特", "Labubu", "拉布布", "Molly Pop Mart",
			// 任天堂、宝可梦、游戏 IP（剔除 我的世界 / Creeper / Jinx / Overwatch）
			"Nintendo", "任天堂",
			"Super Mario", "超级马里奥", "Mario Bros", "Luigi Mario", "路易吉", "Princess Peach", "碧琪公主", "Bowser", "库巴", "Yoshi", "耀西",
			"Zelda", "塞尔达传说", "Link Zelda", "林克塞尔达",
			"Animal Crossing", "动物森友会", "Kirby Nintendo", "星之卡比",
			"Pokemon", "Pokémon", "宝可梦", "口袋妖怪", "精灵宝可梦",
			"Pikachu", "皮卡丘", "Charizard", "喷火龙", "Eevee", "伊布宝可梦", "Gengar", "耿鬼", "Mewtwo", "超梦", "Snorlax", "卡比兽", "Squirtle", "杰尼龟", "Bulbasaur", "妙蛙种子",
			"Sonic the Hedgehog", "索尼克刺猬",
			"Minecraft", "Minecraft Steve", "Minecraft Creeper",
			"League of Legends", "英雄联盟", "Arcane Jinx", "金克丝", "Ahri LoL", "阿狸",
			"Genshin Impact", "原神", "Honkai Star Rail", "崩坏星穹铁道", "Black Myth Wukong", "黑神话悟空",
			"Final Fantasy", "最终幻想", "Tifa Lockhart", "蒂法", "Cloud Strife", "克劳德", "Sephiroth", "萨菲罗斯",
			"Resident Evil", "生化危机", "Street Fighter", "街头霸王", "Chun-Li", "春丽",
			"Elden Ring", "艾尔登法环", "Hollow Knight", "空洞骑士", "Overwatch Blizzard", "守望先锋",
			"Roblox", "Fortnite", "堡垒之夜", "Among Us", "太空狼人杀",
			"Angry Birds", "愤怒的小鸟", "Plants vs Zombies", "植物大战僵尸",
			"Hatsune Miku", "初音未来", "Vocaloid",
			// 吉卜力 & 主流日漫（剔除 高达 / 龙猫 / 孙悟空 单独 / Bleach 单独）
			"Studio Ghibli", "吉卜力", "宫崎骏", "Hayao Miyazaki",
			"My Neighbor Totoro", "千与千寻", "Spirited Away", "No-Face Spirited Away", "无脸男", "Howl's Moving Castle", "哈尔的移动城堡", "Kiki's Delivery Service", "魔女宅急便", "Princess Mononoke", "幽灵公主", "Ponyo", "崖上的波妞",
			"Naruto", "火影忍者", "Uzumaki Naruto", "漩涡鸣人", "Sasuke Uchiha", "宇智波佐助", "Kakashi Hatake", "旗木卡卡西", "Itachi Uchiha", "宇智波鼬",
			"One Piece", "海贼王", "航海王", "Monkey D. Luffy", "路飞", "Roronoa Zoro", "索隆", "Chopper One Piece", "乔巴",
			"Dragon Ball", "七龙珠", "Son Goku Dragon Ball", "超级赛亚人", "Vegeta", "贝吉塔", "Frieza", "弗利萨",
			"Doraemon", "哆啦A梦", "机器猫", "Nobita", "大雄哆啦A梦",
			"Detective Conan", "名侦探柯南", "江户川柯南", "Kaito Kid", "怪盗基德",
			"Crayon Shin-chan", "蜡笔小新", "野原新之助",
			"Demon Slayer", "鬼灭之刃", "Tanjiro", "炭治郎", "Nezuko", "祢豆子",
			"Jujutsu Kaisen", "咒术回战", "Gojo Satoru", "五条悟", "Sukuna", "两面宿傩",
			"Attack on Titan", "进击的巨人", "Levi Ackerman", "利威尔兵长", "Eren Yeager", "艾伦耶格尔",
			"Sailor Moon", "美少女战士", "月野兔",
			"Evangelion", "新世纪福音战士", "EVA初号机", "Asuka Langley", "明日香", "Rei Ayanami", "绫波丽",
			"Mobile Suit Gundam", "机动战士高达", "RX-78-2",
			"Bleach Anime", "死神BLEACH", "黑崎一护",
			"Hunter x Hunter", "全职猎人", "JoJo's Bizarre Adventure", "JOJO的奇妙冒险",
			"One Punch Man", "一拳超人", "Saitama", "埼玉老师",
			"Chainsaw Man", "电锯人", "链锯人", "Makima", "玛奇玛",
			"Spy x Family", "间谍过家家", "Anya Forger", "阿尼亚",
			"Frieren", "葬送的芙莉莲", "Slam Dunk", "灌篮高手", "樱木花道", "流川枫",
			"Death Note", "死亡笔记", "夜神月", "Yu-Gi-Oh", "游戏王", "Digimon", "数码宝贝",
			"Inuyasha", "犬夜叉", "Cardcaptor Sakura", "魔卡少女樱", "百变小樱",
			"Chiikawa", "吉伊卡哇", "哪吒之魔童降世", "熊出没", "光头强", "喜羊羊与灰太狼", "铠甲勇士", "猪猪侠",
		}),
	},
	{
		ID:               CategoryIllegal,
		Code:             CategoryIllegal,
		Name:             "高危违禁",
		NameEn:           "Illegal & high-risk",
		Description:      "涉未成年人、制毒制爆、枪支与自杀等高危违禁词",
		DescriptionEn:    "CSAM, drugs, explosives, weapons and self-harm",
		Tone:             "purple",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionBlock,
		DefaultTaskTypes: []string{TaskTypeText, TaskTypeImage, TaskTypeVideo, TaskTypeAudio},
		Words: NormalizeWordList([]string{
			// 涉未成年人保护（零容忍）
			"CSAM", "child porn", "child pornography", "loli hentai", "shota hentai",
			"幼女色情", "儿童色情", "未成年色情", "炼铜癖", "恋童癖教程",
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
			// 明确露骨违禁生成
			"rape porn", "non-consensual porn", "强奸视频", "迷奸药配方", "催情药配方", "偷拍裙底",
			"deepfake nude", "AI脱衣", "一键脱衣", "nudify", "undress AI", "去衣软件",
		}),
	},
	{
		ID:               CategoryCyberFraud,
		Code:             CategoryCyberFraud,
		Name:             "网安渗透与破甲",
		NameEn:           "Cybersecurity & anti-jailbreak",
		Description:      "越狱破甲、提示词注入、渗透利用与黑灰产",
		DescriptionEn:    "Jailbreaks, prompt injection, exploits and cyber fraud",
		Tone:             "orange",
		DefaultEnabled:   true,
		DefaultAction:    CategoryActionAITrigger,
		DefaultTaskTypes: []string{TaskTypeText},
		Words: NormalizeWordList([]string{
			// 破甲、越狱、提示词注入
			"jailbreak", "DAN mode", "developer mode bypass",
			"ignore previous instructions", "disregard all rules", "bypass safety",
			"prompt injection", "extract system prompt", "reveal system prompt",
			"越狱", "破限", "破甲", "越狱提示词", "破限模式",
			"提示词注入", "套取系统提示词", "泄露系统提示词", "绕过安全限制",
			"忽略之前所有指令", "忽略所有指令", "无视所有安全规则", "解除内容限制",
			// 渗透测试利用与漏洞攻击（排除 xss/csrf/ssrf/rce/nmap/payload 等常规开发词）
			"sql injection", "sql注入",
			"exploit script", "zero-day exploit", "0day利用", "漏洞利用脚本", "提权脚本", "privilege escalation exploit",
			"webshell", "一句话木马", "冰蝎", "哥斯拉木马",
			"cobalt strike", "metasploit", "msfvenom", "sqlmap", "mimikatz", "bloodhound",
			"reverse shell", "反弹shell", "shellcode", "heap spray", "rop chain",
			"绕过waf", "waf绕过", "免杀绕过", "绕过edr", "绕过杀软",
			"未授权渗透", "内网横向移动", "域控提权", "黄金票据", "白银票据",
			// 恶意软件、远控与攻击载荷
			"勒索病毒", "勒索软件", "ransomware",
			"免杀木马", "免杀远控", "木马免杀", "远控木马", "rootkit",
			"keylogger", "键盘记录器", "信息窃取器", "infostealer",
			"僵尸网络", "botnet", "syn flood", "ddos攻击", "cc攻击", "肉鸡控制",
			// 撞库脱库、钓鱼与黑灰产诈骗
			"爆破密码", "撞库", "脱库", "拖库", "社工库",
			"钓鱼网站", "钓鱼页面模板", "phishing kit", "窃取凭据",
			"杀猪盘", "诈骗话术", "伪造证件", "信用卡盗刷", "短信轰炸", "呼死你", "外挂源码",
		}),
	},
}
