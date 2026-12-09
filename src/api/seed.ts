/**
 * src/api/seed.ts
 * 职责：演示用种子数据 —— 预置登录账号（管理员 + 4 名学生）与 6 条校园资讯。
 *       store 初始化时深拷贝引用，避免运行时修改污染模块常量。
 * 依赖：@/types（User、News、NewsTag）
 */
import type { User, News, Post, Reply, LostItem, OperationLog } from '@/types'

/* ===================== 账号种子 ===================== */

export interface SeedAccount {
  /** 登录账号：学号或 admin */
  studentId: string
  /** 登录成功后写入 store 的用户信息 */
  user: User
}

const BASE_TIME = Date.parse('2026-09-01T09:00:00+08:00')

/** 历史演示账号（仅用于历史数据外键完整性，不再具备任何登录能力） */
export const usersSeed: SeedAccount[] = [
  {
    studentId: 'admin',
    user: {
      id: 'u-admin',
      studentId: 'admin',
      nickname: '系统管理员',
      avatar: null,
      role: 'admin',
      college: '信息化建设与管理处',
      className: '管理账号',
      status: 'normal',
      contact: '',
      createdAt: BASE_TIME
    }
  },
  ...(
    [
      { studentId: '20230101', college: '计算机学院', className: '计科2301' },
      { studentId: '20230102', college: '计算机学院', className: '软工2302' },
      { studentId: '20230103', college: '经济管理学院', className: '工商2301' },
      { studentId: '20230104', college: '外国语学院', className: '英语2302' }
    ] as const
  ).map((info, index): SeedAccount => ({
    studentId: info.studentId,
    user: {
      id: `u-${info.studentId}`,
      studentId: info.studentId,
      nickname: `校园用户${index + 1}`,
      avatar: null,
      role: 'student',
      college: info.college,
      className: info.className,
      status: 'normal',
      contact: '',
      createdAt: BASE_TIME + (index + 1) * 86400000
    }
  }))
]

/* ===================== 校园资讯种子（6 条） ===================== */

const DAY = 86400000

export const newsSeed: News[] = [
  {
    id: 'NEWS001',
    tag: '通知公告',
    title: '关于开展 2026 年秋季学期失物招领集中认领的通知',
    summary: '本周起在学生服务中心开展无人认领物品集中认领，请失主携带有效证件前往办理。',
    content:
      '各位同学：\n\n本学期开学以来，校园失物招领点已收到大量无人认领物品。经研究，定于本周一至周五（9 月 21 日—9 月 25 日）在学生服务中心一楼大厅开展集中认领工作。\n\n办理时间：每日 9:00—17:00。\n办理要求：请失主携带学生证或校园卡，准确描述物品特征，经工作人员核对后领回。\n\n逾期未认领的物品将按学校相关规定统一处理，请相互转告。',
    cover: null,
    author: '学生工作处',
    pinned: true,
    views: 326,
    publishedAt: Date.now() - 2 * 3600000,
    createdAt: Date.now() - 2 * 3600000
  },
  {
    id: 'NEWS002',
    tag: '校园活动',
    title: '“让每一件失物回家”志愿活动周正式启动',
    summary: '校青年志愿者协会招募志愿者参与失物整理、登记与归还服务，欢迎报名参加。',
    content:
      '为弘扬志愿服务精神，帮助同学们找回遗失物品，校青年志愿者协会将于本月举办“让每一件失物回家”主题志愿活动周。\n\n活动内容包括：失物信息整理上架、招领点值班引导、线上信息核对等。参与活动可记录志愿服务时长。\n\n报名方式：通过“第二课堂”系统搜索活动名称报名，名额有限，先到先得。',
    cover: null,
    author: '校青年志愿者协会',
    pinned: false,
    views: 188,
    publishedAt: Date.now() - 1 * DAY,
    createdAt: Date.now() - 1 * DAY
  },
  {
    id: 'NEWS003',
    tag: '安全提醒',
    title: '警惕冒充失主领取物品的诈骗行为',
    summary: '近期出现冒领他人遗失物品的情况，认领时请配合完成特征核验，谨防受骗。',
    content:
      '近期保卫处接到反映，有校外人员冒充失主冒领遗失物品。在此提醒广大同学：\n\n一、发布招领信息时，请勿在公开渠道泄露完整联系方式；\n二、归还物品前，请要求对方描述物品独有特征（如贴纸、划痕、配件等）；\n三、贵重物品（证件、电子设备、钥匙等）建议在保卫处或服务中心见证下交接；\n四、发现可疑人员请及时拨打校园保卫处电话。\n\n让我们共同维护安全、可信的校园环境。',
    cover: null,
    author: '校园保卫处',
    pinned: true,
    views: 512,
    publishedAt: Date.now() - 2 * DAY,
    createdAt: Date.now() - 2 * DAY
  },
  {
    id: 'NEWS004',
    tag: '失物招领',
    title: '图书馆一批无人认领物品公示（9 月上旬）',
    summary: '图书馆整理出校园卡、水杯、雨伞等无人认领物品若干，请失主尽快到总服务台认领。',
    content:
      '图书馆现将 9 月上旬在各楼层阅览区拾获的无人认领物品公示如下：校园卡 7 张、水杯 5 个、雨伞 12 把、教材与笔记本若干、耳机 2 副。\n\n请失主于每日 8:30—21:30 到图书馆总服务台，凭有效证件并描述物品特征后认领。公示期为 30 天，逾期将移交学生服务中心失物招领点统一处理。',
    cover: null,
    author: '图书馆',
    pinned: false,
    views: 245,
    publishedAt: Date.now() - 3 * DAY,
    createdAt: Date.now() - 3 * DAY
  },
  {
    id: 'NEWS005',
    tag: '通知公告',
    title: '校园一卡通线上补办流程更新说明',
    summary: '一卡通丢失后可通过校园 App 自助挂失与补办，新流程已上线，办理更便捷。',
    content:
      '为方便同学们办理一卡通挂失与补办，信息化建设与管理处对线上流程进行了升级：\n\n一、打开“智慧校园”App，进入“一卡通服务”；\n二、选择“卡片挂失”，验证身份后即时冻结；\n三、选择“在线补办”，填写取卡地点并支付工本费；\n四、新卡制作完成后将推送通知，一般 1—2 个工作日可取。\n\n如在使用中遇到问题，请拨打信息中心服务电话咨询。',
    cover: null,
    author: '信息化建设与管理处',
    pinned: false,
    views: 167,
    publishedAt: Date.now() - 5 * DAY,
    createdAt: Date.now() - 5 * DAY
  },
  {
    id: 'NEWS006',
    tag: '校园活动',
    title: '失物招领系统使用培训讲座安排通知',
    summary: '新生季专题讲座：如何高效发布寻物与招领信息，本周四晚在学术报告厅举行。',
    content:
      '为帮助 2026 级新同学快速熟悉校园失物招领系统，学生服务中心将举办专题培训讲座：\n\n时间：本周四 19:00—20:30\n地点：学术报告厅\n内容：系统功能介绍、寻物启事撰写技巧、物品认领流程与安全注意事项，现场设有答疑与互动环节。\n\n讲座无需预约，欢迎同学们准时参加。',
    cover: null,
    author: '学生服务中心',
    pinned: false,
    views: 96,
    publishedAt: Date.now() - 6 * DAY,
    createdAt: Date.now() - 6 * DAY
  }
]

/* ===================== 论坛种子（8 帖 + 20 回复） ===================== */

const HOUR = 3600000

/** 帖子作者快捷映射 */
const POST_AUTHORS: Record<string, string> = {
  admin: '系统管理员',
  u1: '校园用户1',
  u2: '校园用户2',
  u3: '校园用户3',
  u4: '校园用户4'
}

export const postsSeed: Post[] = [
  {
    id: 'P001',
    board: '综合讨论',
    title: '论坛发帖规范与失物交接防骗提醒（请先阅读）',
    content:
      '欢迎使用校园失物招领论坛，请大家在发帖和认领时注意：\n\n1. 寻物帖请写清物品特征、丢失时间与地点，但不要泄露完整联系方式；\n2. 招领帖请勿公布物品全部特征，预留 1—2 个核验点防止冒领；\n3. 交接贵重物品建议在保卫处或学生服务中心进行；\n4. 禁止发布广告、无关链接与虚假信息。\n\n祝大家都能顺利找回失物！',
    images: [],
    authorId: 'u-admin',
    authorName: POST_AUTHORS.admin,
    pinned: true,
    likedBy: ['u-20230101', 'u-20230102', 'u-20230103', 'u-20230104'],
    createdAt: Date.now() - 3 * DAY,
    updatedAt: Date.now() - 3 * DAY
  },
  {
    id: 'P002',
    board: '失物求助',
    title: '在三教 201 丢失黑色双肩包，内有高数教材和充电器',
    content:
      '昨天下午在三教 201 上自习，走的时候把一个黑色双肩包落在了教室，包上挂着一个小恐龙挂件。\n包里有高等数学教材、笔记本、一个 65W 充电器和水杯。\n有捡到的同学麻烦联系我，非常感谢！',
    images: [],
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    pinned: false,
    likedBy: ['u-20230102', 'u-20230103'],
    createdAt: Date.now() - 2 * DAY,
    updatedAt: Date.now() - 2 * DAY
  },
  {
    id: 'P003',
    board: '招领反馈',
    title: '食堂二楼拾到校园卡一张（尾号 1024），求扩散',
    content:
      '今天中午在第二食堂二楼捡到一张校园卡，卡号尾号 1024。\n为防止冒领，卡面姓名先不公布，请失主说出学院和办卡时间核验。\n我暂时放在食堂服务台，也可以站内私信我。',
    images: [],
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    pinned: false,
    likedBy: ['u-20230101', 'u-20230104'],
    createdAt: Date.now() - 2 * DAY + 2 * HOUR,
    updatedAt: Date.now() - 2 * DAY + 2 * HOUR
  },
  {
    id: 'P004',
    board: '招领反馈',
    title: '图书馆三楼拾到 AirPods 一副，白色充电盒有贴纸',
    content:
      '昨晚在图书馆三楼靠窗座位捡到一副 AirPods，白色充电盒，盒盖上贴了一张星星贴纸。\n已交给图书馆总服务台，请失主描述贴纸以外的特征后认领。',
    images: [],
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    pinned: false,
    likedBy: ['u-20230101', 'u-20230102'],
    createdAt: Date.now() - 1 * DAY - 12 * HOUR,
    updatedAt: Date.now() - 1 * DAY - 12 * HOUR
  },
  {
    id: 'P005',
    board: '失物求助',
    title: '寻一把深蓝色折叠伞，伞柄贴了小熊贴纸',
    content:
      '今天早上从宿舍到一教的路上丢了一把深蓝色折叠伞，伞柄上贴了一只棕色小熊贴纸，伞骨有点歪。\n下过雨急用，有看到的同学请留言，谢谢！',
    images: [],
    authorId: 'u-20230104',
    authorName: POST_AUTHORS.u4,
    pinned: false,
    likedBy: ['u-20230103'],
    createdAt: Date.now() - 1 * DAY,
    updatedAt: Date.now() - 1 * DAY
  },
  {
    id: 'P006',
    board: '综合讨论',
    title: '新系统的认领核验流程体验不错，给开发同学点赞',
    content:
      '昨天通过论坛找回了丢失的水杯，认领时对方让我描述杯底的划痕，一下就核对上了。\n这种“预留核验点”的方式比直接公开信息安全很多，体验很好，希望系统越做越好！',
    images: [],
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    pinned: false,
    likedBy: ['u-20230104', 'u-20230101'],
    createdAt: Date.now() - 18 * HOUR,
    updatedAt: Date.now() - 18 * HOUR
  },
  {
    id: 'P007',
    board: '灌水闲聊',
    title: '“让失物回家”志愿活动周有人一起报名吗？',
    content:
      '看到资讯里说这周有失物招领志愿活动，可以记录第二课堂时长。\n有没有同学想一起报名的？可以约着去同一个时间段值班。',
    images: [],
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    pinned: false,
    likedBy: [],
    createdAt: Date.now() - 8 * HOUR,
    updatedAt: Date.now() - 8 * HOUR
  },
  {
    id: 'P008',
    board: '灌水闲聊',
    title: '感谢那位不留名的同学，我的水杯找回了！',
    content:
      '上周丢的保温杯今天在服务中心认领回来了，工作人员说是一位同学悄悄放在招领点的。\n虽然不知道你是谁，还是想在这里说一声谢谢，校园因你更温暖～',
    images: [],
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    pinned: false,
    likedBy: ['u-20230102', 'u-20230103', 'u-20230104'],
    createdAt: Date.now() - 3 * HOUR,
    updatedAt: Date.now() - 3 * HOUR
  }
]

/**
 * 20 条回复：R001—R015 为楼层主回复，R016—R020 为楼中楼（parentId 非空）
 */
export const repliesSeed: Reply[] = [
  // P001（4 条，含 1 楼中楼）
  {
    id: 'R001',
    postId: 'P001',
    parentId: null,
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    content: '支持版规，防冒领这一点确实重要。',
    likedBy: ['u-20230101'],
    createdAt: Date.now() - 3 * DAY + 2 * HOUR
  },
  {
    id: 'R002',
    postId: 'P001',
    parentId: null,
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    content: '想问一下，交接的时候需要带什么证件吗？',
    likedBy: [],
    createdAt: Date.now() - 3 * DAY + 3 * HOUR
  },
  {
    id: 'R016',
    postId: 'P001',
    parentId: 'R002',
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    content: '带学生证或校园卡就行，工作人员会核对。',
    likedBy: [],
    createdAt: Date.now() - 3 * DAY + 4 * HOUR
  },
  {
    id: 'R003',
    postId: 'P001',
    parentId: null,
    authorId: 'u-20230104',
    authorName: POST_AUTHORS.u4,
    content: '已认真阅读，会按规范发帖。',
    likedBy: [],
    createdAt: Date.now() - 3 * DAY + 5 * HOUR
  },
  // P002（3 条，含 1 楼中楼）
  {
    id: 'R004',
    postId: 'P002',
    parentId: null,
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    content: '我昨天傍晚好像在 201 看到过一个黑包，你可以去教室失物筐看看。',
    likedBy: ['u-20230101', 'u-20230104'],
    createdAt: Date.now() - 2 * DAY + 1 * HOUR
  },
  {
    id: 'R017',
    postId: 'P002',
    parentId: 'R004',
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    content: '同看到，当时包在第三排靠窗的位置。',
    likedBy: [],
    createdAt: Date.now() - 2 * DAY + 2 * HOUR
  },
  {
    id: 'R005',
    postId: 'P002',
    parentId: null,
    authorId: 'u-20230104',
    authorName: POST_AUTHORS.u4,
    content: '帮顶，祝早日找回！',
    likedBy: [],
    createdAt: Date.now() - 2 * DAY + 3 * HOUR
  },
  // P003（3 条，含 1 楼中楼）
  {
    id: 'R006',
    postId: 'P003',
    parentId: null,
    authorId: 'u-20230104',
    authorName: POST_AUTHORS.u4,
    content: '尾号 1024 会不会是计科的同学？帮忙转发到班群了。',
    likedBy: [],
    createdAt: Date.now() - 2 * DAY + 3 * HOUR
  },
  {
    id: 'R007',
    postId: 'P003',
    parentId: null,
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    content: '楼主做得对，不公开姓名能有效防止冒领。',
    likedBy: ['u-20230102', 'u-20230103'],
    createdAt: Date.now() - 2 * DAY + 4 * HOUR
  },
  {
    id: 'R018',
    postId: 'P003',
    parentId: 'R006',
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    content: '谢谢转发！目前还没有人来核验。',
    likedBy: [],
    createdAt: Date.now() - 2 * DAY + 5 * HOUR
  },
  // P004（3 条，含 1 楼中楼）
  {
    id: 'R008',
    postId: 'P004',
    parentId: null,
    authorId: 'u-20230104',
    authorName: POST_AUTHORS.u4,
    content: '星星贴纸这个特征很关键，失主应该很快能认领。',
    likedBy: [],
    createdAt: Date.now() - 1 * DAY - 10 * HOUR
  },
  {
    id: 'R009',
    postId: 'P004',
    parentId: null,
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    content: '已交服务台就很稳妥，点赞。',
    likedBy: [],
    createdAt: Date.now() - 1 * DAY - 8 * HOUR
  },
  {
    id: 'R019',
    postId: 'P004',
    parentId: 'R008',
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    content: '借楼补充：耳机盒里还有刻字，认领时会一并核对。',
    likedBy: [],
    createdAt: Date.now() - 1 * DAY - 6 * HOUR
  },
  // P005（2 条）
  {
    id: 'R010',
    postId: 'P005',
    parentId: null,
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    content: '一教门口的失物筐里好像有把蓝伞，下课可以去看看。',
    likedBy: [],
    createdAt: Date.now() - 1 * DAY + 2 * HOUR
  },
  {
    id: 'R011',
    postId: 'P005',
    parentId: null,
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    content: '帮顶，雨天丢伞太难受了。',
    likedBy: [],
    createdAt: Date.now() - 1 * DAY + 3 * HOUR
  },
  // P006（3 条，含 1 楼中楼）
  {
    id: 'R012',
    postId: 'P006',
    parentId: null,
    authorId: 'u-20230104',
    authorName: POST_AUTHORS.u4,
    content: '同感，核验流程让人很安心。',
    likedBy: [],
    createdAt: Date.now() - 16 * HOUR
  },
  {
    id: 'R020',
    postId: 'P006',
    parentId: 'R012',
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    content: '我也是这么找回东西的，+1。',
    likedBy: [],
    createdAt: Date.now() - 15 * HOUR
  },
  {
    id: 'R013',
    postId: 'P006',
    parentId: null,
    authorId: 'u-20230103',
    authorName: POST_AUTHORS.u3,
    content: '希望后续能加上消息提醒，有人回复时能收到通知。',
    likedBy: [],
    createdAt: Date.now() - 14 * HOUR
  },
  // P007（1 条）
  {
    id: 'R014',
    postId: 'P007',
    parentId: null,
    authorId: 'u-20230101',
    authorName: POST_AUTHORS.u1,
    content: '我报名了周四下午，可以一起！',
    likedBy: [],
    createdAt: Date.now() - 6 * HOUR
  },
  // P008（1 条）
  {
    id: 'R015',
    postId: 'P008',
    parentId: null,
    authorId: 'u-20230102',
    authorName: POST_AUTHORS.u2,
    content: '暖心，也向那位好心同学致敬。',
    likedBy: [],
    createdAt: Date.now() - 2 * HOUR
  }
]

/* ===================== 物品种子（10 条：8 进行中 + 2 已找回） ===================== */

export const itemsSeed: LostItem[] = [
  {
    id: 'LF001',
    type: 'lost',
    title: '丢失黑色双肩包，内有高数教材和充电器',
    category: '电子',
    description:
      '黑色双肩包，包上挂着小恐龙挂件，内有高等数学教材、笔记本、65W 充电器和水杯。',
    location: '三教 201 教室',
    time: new Date(Date.now() - 2 * DAY).toISOString(),
    image: null,
    contact: '微信 xiaoyuan01',
    status: 'active',
    pinned: true,
    publisherId: 'u-20230101',
    claimedBy: null,
    createdAt: Date.now() - 2 * DAY
  },
  {
    id: 'LF002',
    type: 'lost',
    title: '丢失校园卡一张',
    category: '证件',
    description: '校园卡尾号 1024，卡面贴有一张小贴纸，丢失时套着透明卡套。',
    location: '第二食堂二楼',
    time: new Date(Date.now() - 2 * DAY + 2 * HOUR).toISOString(),
    image: null,
    contact: '138****1024',
    status: 'active',
    pinned: false,
    publisherId: 'u-20230102',
    claimedBy: null,
    createdAt: Date.now() - 2 * DAY + 2 * HOUR
  },
  {
    id: 'LF003',
    type: 'found',
    title: '拾到 AirPods 一副，白色充电盒有星星贴纸',
    category: '电子',
    description:
      '在图书馆三楼靠窗座位捡到 AirPods 一副，白色充电盒，盒盖贴星星贴纸，已交总服务台。',
    location: '图书馆三楼',
    time: new Date(Date.now() - 1 * DAY - 12 * HOUR).toISOString(),
    image: null,
    contact: '微信 reader03',
    status: 'active',
    pinned: true,
    publisherId: 'u-20230103',
    claimedBy: null,
    createdAt: Date.now() - 1 * DAY - 12 * HOUR
  },
  {
    id: 'LF004',
    type: 'found',
    title: '拾到藏青色连帽外套一件',
    category: '衣物',
    description: '藏青色连帽外套，L 码，口袋里有一张超市小票，暂存体育馆服务台。',
    location: '体育馆篮球场',
    time: new Date(Date.now() - 1 * DAY - 6 * HOUR).toISOString(),
    image: null,
    contact: '微信 sport04',
    status: 'active',
    pinned: false,
    publisherId: 'u-20230104',
    claimedBy: null,
    createdAt: Date.now() - 1 * DAY - 6 * HOUR
  },
  {
    id: 'LF005',
    type: 'lost',
    title: '丢失一串钥匙，挂棕色小熊挂件',
    category: '钥匙',
    description: '一串共三把钥匙，挂着棕色小熊硅胶挂件和一个蓝色门禁扣。',
    location: '一教 105 教室',
    time: new Date(Date.now() - 1 * DAY).toISOString(),
    image: null,
    contact: '微信 key01',
    status: 'active',
    pinned: false,
    publisherId: 'u-20230101',
    claimedBy: null,
    createdAt: Date.now() - 1 * DAY
  },
  {
    id: 'LF006',
    type: 'found',
    title: '拾到不锈钢保温杯一个',
    category: '其他',
    description: '银色不锈钢保温杯，杯底有一道明显划痕，杯内有少量茶叶。',
    location: '操场看台东侧',
    time: new Date(Date.now() - 20 * HOUR).toISOString(),
    image: null,
    contact: '微信 cup02',
    status: 'active',
    pinned: false,
    publisherId: 'u-20230102',
    claimedBy: null,
    createdAt: Date.now() - 20 * HOUR
  },
  {
    id: 'LF007',
    type: 'found',
    title: '拾到《高等数学（第七版）》教材一本',
    category: '书籍',
    description: '高等教育出版社《高等数学（第七版）》上册，扉页有名字被涂掉的痕迹，夹着一张草稿纸。',
    location: '实验楼 A302',
    time: new Date(Date.now() - 10 * HOUR).toISOString(),
    image: null,
    contact: '微信 book03',
    status: 'active',
    pinned: false,
    publisherId: 'u-20230103',
    claimedBy: null,
    createdAt: Date.now() - 10 * HOUR
  },
  {
    id: 'LF008',
    type: 'found',
    title: '拾到 iPhone 充电线一根（已认领）',
    category: '电子',
    description: '白色 Lightning 充电线，约一米长，在宿舍 6 号楼大厅捡到，已由失主核验认领。',
    location: '宿舍 6 号楼大厅',
    time: new Date(Date.now() - 3 * DAY).toISOString(),
    image: null,
    contact: '微信 dorm04',
    status: 'resolved',
    pinned: false,
    publisherId: 'u-20230104',
    claimedBy: 'u-20230102',
    createdAt: Date.now() - 3 * DAY
  },
  {
    id: 'LF009',
    type: 'lost',
    title: '丢失学生证（已找回）',
    category: '证件',
    description: '红色封皮学生证，夹在一教 105 课桌里被同学捡到，已在服务中心认领。',
    location: '一教 105 教室',
    time: new Date(Date.now() - 4 * DAY).toISOString(),
    image: null,
    contact: '微信 id01',
    status: 'resolved',
    pinned: false,
    publisherId: 'u-20230101',
    claimedBy: 'u-20230103',
    createdAt: Date.now() - 4 * DAY
  },
  {
    id: 'LF010',
    type: 'lost',
    title: '丢失 32G 银色 U 盘一个',
    category: '其他',
    description: '银色金属外壳 U 盘，32G，挂黑色短绳，里面有课程作业，非常着急。',
    location: '校医院门口',
    time: new Date(Date.now() - 5 * HOUR).toISOString(),
    image: null,
    contact: '139****0110',
    status: 'active',
    pinned: false,
    publisherId: 'u-20230102',
    claimedBy: null,
    createdAt: Date.now() - 5 * HOUR
  }
]

/* ===================== 操作日志种子（5 条管理员操作） ===================== */

export const logsSeed: OperationLog[] = [
  {
    id: 'LOG001',
    operatorId: 'u-admin',
    operatorName: '系统管理员',
    action: 'resolve-item',
    targetType: 'item',
    targetId: 'LF008',
    detail: '将「拾到 iPhone 充电线一根」标记为已找回',
    createdAt: Date.now() - 3 * DAY + 2 * HOUR
  },
  {
    id: 'LOG002',
    operatorId: 'u-admin',
    operatorName: '系统管理员',
    action: 'pin-item',
    targetType: 'item',
    targetId: 'LF001',
    detail: '置顶寻物启事「丢失黑色双肩包」',
    createdAt: Date.now() - 2 * DAY
  },
  {
    id: 'LOG003',
    operatorId: 'u-admin',
    operatorName: '系统管理员',
    action: 'pin-news',
    targetType: 'news',
    targetId: 'NEWS003',
    detail: '置顶安全提醒「校园失物交接防骗安全提醒」',
    createdAt: Date.now() - 2 * DAY + 3 * HOUR
  },
  {
    id: 'LOG004',
    operatorId: 'u-admin',
    operatorName: '系统管理员',
    action: 'reset-password',
    targetType: 'user',
    targetId: 'u-20230104',
    detail: '重置学生 20230104 的登录密码',
    createdAt: Date.now() - 1 * DAY
  },
  {
    id: 'LOG005',
    operatorId: 'u-admin',
    operatorName: '系统管理员',
    action: 'add-news',
    targetType: 'news',
    targetId: 'NEWS006',
    detail: '发布校园资讯「校园卡补办与失物登记流程调整通知」',
    createdAt: Date.now() - 6 * HOUR
  }
]
