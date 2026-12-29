/* PhotoStudio — 内置摄影教程数据。
 *
 * 内容为 PhotoStudio 原创整理，只引用公开的权威学习资源作为延伸阅读。
 * 数据完全离线，不包含网络请求、脚本注入或外部 iframe。
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  if (root) root.PhotoStudioTutorials = data;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const categories = [
    { id: 'basics', name: '摄影基础', description: '先把曝光、对焦和清晰度这些底层变量弄明白。' },
    { id: 'composition', name: '构图', description: '让画面有重点、有秩序，也有可读的视觉路径。' },
    { id: 'light-color', name: '光线与色彩', description: '理解光的方向、质感，以及色彩如何影响情绪。' },
    { id: 'genre', name: '题材实践', description: '把人像、风光等常见题材放进可执行的拍摄流程。' },
    { id: 'workflow', name: '后期与输出', description: '用非破坏的方式整理、修图和交付照片。' }
  ];

  const tutorials = [
    {
      id: 'exposure-triangle',
      title: '曝光三要素：光圈、快门与 ISO 的平衡',
      category: 'basics',
      level: '入门',
      minutes: 8,
      summary: '曝光不是把画面“调亮”这么简单。光圈、快门和 ISO 共同决定亮度，也分别影响景深、运动模糊和噪点。',
      objectives: [
        '说出光圈、快门、ISO 各自影响什么',
        '在保持曝光不变时，判断该优先调整哪一个变量',
        '用直方图而不是屏幕亮度判断曝光'
      ],
      sections: [
        {
          heading: '先理解三个变量',
          paragraphs: [
            '光圈控制进光孔的大小，也控制景深。f 值越小，进光越多、背景越容易虚化；f 值越大，进光越少、前后景越容易同时清晰。快门控制传感器接收光的时间，也决定运动物体是凝固还是拖影。ISO 则放大信号，数值越高画面越亮，但噪点和色彩损失通常越明显。',
            '三者是联动的：把光圈开大一档，就要用更快快门或更低 ISO 抵消；把 ISO 提高一档，就要收小光圈或加快快门。拍摄时不要同时乱动三个变量，先明确这张照片最重要的目标，再保留一个关键变量。'
          ],
          keyPoints: [
            '人像优先看景深，运动优先看快门，弱光再权衡 ISO',
            '不要用屏幕亮度判断曝光，屏幕会随环境光变化',
            '高光一旦过曝，后期通常无法找回细节'
          ]
        },
        {
          heading: '按拍摄目标排序',
          paragraphs: [
            '拍走动的人像时，先保证快门足以凝固表情，再用光圈和 ISO 补足曝光；拍风景时，先用光圈确定需要的景深，再考虑快门和 ISO；拍舞台、夜景等弱光场景时，先确认可接受的噪点上限，再尽量保住快门。这个顺序比背参数更重要。',
            '直方图是判断曝光的可靠工具：山峰靠右但不高光溢出，通常说明暗部保留了更多信息；山峰贴住右边缘并形成断崖，说明高光可能已经丢失。不同题材可以有不同的亮度目标，但“保住高光、保留后期空间”是稳妥的起点。'
          ],
          keyPoints: [
            '先定目标，再调参数，不要追求一套万能数值',
            '亮部细节通常比暗部更难恢复',
            '同一场景多拍几张，用不同曝光做安全备份'
          ]
        }
      ],
      practice: {
        title: '三张照片练曝光',
        steps: [
          '在同一位置拍摄三张：一张优先大光圈，一张优先快快门，一张优先低 ISO。',
          '让三张照片亮度接近，记录每次改动了什么。',
          '比较背景虚化、运动状态和噪点，写下你最在意的那一项。'
        ],
        checklist: [
          '我能解释为什么改动了这个变量',
          '我检查了直方图而不是只看屏幕',
          '我知道这张照片最不能牺牲的是什么'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Photography basics', url: 'https://www.adobe.com/creativecloud/photography/basics.html' },
        { name: 'Cambridge in Colour', title: 'Camera Exposure', url: 'https://www.cambridgeincolour.com/tutorials/camera-exposure.htm' },
        { name: 'Cambridge in Colour', title: 'Understanding Histograms', url: 'https://www.cambridgeincolour.com/tutorials/histograms1.htm' }
      ]
    },
    {
      id: 'focus-and-depth',
      title: '对焦与景深：让该清楚的地方真的清楚',
      category: 'basics',
      level: '入门',
      minutes: 7,
      summary: '清晰不是“整张都锐”，而是把视觉重点放在焦平面上，并让前后景按照你的表达意图自然虚化。',
      objectives: [
        '理解焦平面、景深和安全快门',
        '根据主体和背景选择对焦点',
        '用光圈和拍摄距离控制虚化程度'
      ],
      sections: [
        {
          heading: '先找对焦，再谈景深',
          paragraphs: [
            '对焦点决定哪一层最清楚。人像通常把对焦点放在靠近镜头的那只眼睛上，风光则根据前景或主体选择焦点。自动对焦时要注意相机是否真的锁在主体上，而不是锁在背景的高反差边缘；半按快门后重新构图也可能让焦点发生偏移。',
            '景深是“看起来可接受的清晰范围”，不是一条绝对边界。光圈越大、焦距越长、主体越近，景深越浅；光圈越小、焦距越短、主体越远，景深越深。浅景深适合隔离主体，深景深适合交代环境，但小光圈过度收缩也可能带来衍射，反而降低整体清晰度。'
          ],
          keyPoints: [
            '人像优先对焦眼睛，风光先决定焦点落在哪一层',
            '对焦后轻微移动相机会改变焦平面',
            '不要为了“全清晰”把光圈无限收小'
          ]
        },
        {
          heading: '把清晰度当成系统结果',
          paragraphs: [
            '一张照片是否清楚，取决于对焦、快门、镜头、传感器和后期锐化的共同结果。手持拍摄时，快门速度要足以抵消手抖和主体运动；使用长焦或暗光时，应提高快门或使用稳定支撑，而不是只依赖后期锐化。',
            '检查照片时，放大到 100% 看主体边缘，再回到整体看视觉感受。轻微锐化可以让输出更干净，但过度锐化会放大噪点、在轮廓上产生白边。先解决拍摄时的清晰度，再让后期做适度收尾。'
          ],
          keyPoints: [
            '先检查眼睛、文字或主体边缘是否真的合焦',
            '运动模糊不能靠锐化真正修复',
            '锐化是收尾，不是补救失焦的替代品'
          ]
        }
      ],
      practice: {
        title: '同一主体的三档景深',
        steps: [
          '找一个离背景有明显距离的主体。',
          '保持构图和焦距不变，分别用大、中、小光圈各拍一张。',
          '比较背景虚化、主体边缘和画面整体的清晰感。'
        ],
        checklist: [
          '我能指出焦平面落在哪里',
          '我知道光圈变化影响了哪些区域',
          '我没有把“背景虚化”误认为“主体一定清楚”'
        ]
      },
      references: [
        { name: 'Cambridge in Colour', title: 'Depth of Field', url: 'https://www.cambridgeincolour.com/tutorials/depth-of-field.htm' },
        { name: 'Adobe', title: 'Photography basics', url: 'https://www.adobe.com/creativecloud/photography/basics.html' },
        { name: 'Canon', title: 'Photography basics', url: 'https://www.canon.co.uk/get-inspired/tips-and-techniques/photography-basics/' }
      ]
    },
    {
      id: 'composition-foundations',
      title: '构图：先让画面有一个明确的重点',
      category: 'composition',
      level: '入门',
      minutes: 8,
      summary: '构图不是套三分法，而是安排主体、留白、线条和层次，让观看者知道先看哪里、再看哪里。',
      objectives: [
        '判断画面中的视觉重心',
        '用留白、线条和重复建立秩序',
        '在拍摄前检查边缘和背景干扰'
      ],
      sections: [
        {
          heading: '从视觉重心开始',
          paragraphs: [
            '构图的第一步不是找网格，而是决定这张照片要让谁或什么成为主角。主体可以是一个人、一束光、一条路，也可以是一种重复的节奏。主体确定后，再决定把它放在画面中心、偏左还是偏右；中心构图强调稳定和直接，偏离中心则更容易产生方向感和故事感。',
            '三分法、黄金分割、对称和框架都只是组织视觉重心的工具，不是评分标准。一个偏离网格但重点清楚的画面，比机械套用网格却让视线四处游移的画面更有力量。拍摄前先问自己：如果只能留下一个元素，我会留下什么？'
          ],
          keyPoints: [
            '先确定主角，再决定把它放在哪里',
            '网格是工具，不是必须完成的作业',
            '主体越小，越需要干净的背景和明确的引导'
          ]
        },
        {
          heading: '用线条、留白和层次引导视线',
          paragraphs: [
            '道路、栏杆、光束、视线和明暗边界都能成为引导线，把观看者带向主体。留白不是浪费空间，而是给主体呼吸和方向感：人物看向右侧时，右侧留出空间通常更自然；主体靠近边缘时，要确认裁切没有造成压迫。',
            '层次来自前景、中景和背景的关系。前景可以提供进入画面的入口，中景承载主体，背景交代环境或情绪。拍摄前沿着画面四条边看一圈，检查是否有抢眼的亮点、杂乱物或被切掉一半的人头；很多“构图问题”其实是边缘管理问题。'
          ],
          keyPoints: [
            '让线条指向主体，而不是把视线带出画面',
            '留白要服务于方向和情绪',
            '边缘的杂物和半截物体最容易被忽略'
          ]
        }
      ],
      practice: {
        title: '同一场景的三种取景',
        steps: [
          '选择一个固定场景，先拍一张中心构图。',
          '再拍一张把主体放在画面一侧、用环境讲故事的版本。',
          '最后靠近或改变高度，用前景增加一层空间。'
        ],
        checklist: [
          '每张照片我都能指出第一视觉落点',
          '我检查了四条边和背景',
          '我没有为了网格牺牲主体关系'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Photo composition', url: 'https://www.adobe.com/creativecloud/photography/discover/photo-composition.html' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' },
        { name: 'Cambridge in Colour', title: 'Photography Tutorials', url: 'https://www.cambridgeincolour.com/tutorials.htm' }
      ]
    },
    {
      id: 'light-direction-quality',
      title: '光线：方向、质感与白平衡',
      category: 'light-color',
      level: '入门',
      minutes: 9,
      summary: '同一个主体在不同光线下会呈现完全不同的立体感和情绪。先看光从哪里来，再看光有多硬、色温如何。',
      objectives: [
        '辨认顺光、侧光、逆光和顶光的效果',
        '判断硬光与软光的阴影特征',
        '用白平衡和反射光控制色偏与反差'
      ],
      sections: [
        {
          heading: '先找光的方向',
          paragraphs: [
            '顺光让颜色和细节直接呈现，但立体感较弱；侧光会在主体表面形成明暗过渡，最适合表现纹理、体积和脸部结构；逆光能勾出轮廓和空气感，却容易让主体变暗，需要补光或接受剪影；顶光常出现在正午，会在眼窝、鼻下和下巴留下明显阴影。',
            '拍摄前绕着主体走一小步，观察阴影往哪里落。阴影长度、边缘和方向就是光线的说明书。不要只看主体亮不亮，还要看背景是否被照亮、暗部是否还能保留信息。'
          ],
          keyPoints: [
            '侧光塑造体积，顺光交代颜色，逆光制造轮廓',
            '阴影的方向和边缘比亮度更能说明光质',
            '改变拍摄角度往往比更换器材更快改善光线'
          ]
        },
        {
          heading: '硬光、软光与色温',
          paragraphs: [
            '硬光来自面积小或距离远的光源，阴影边缘清楚、反差大，适合表现力量、形状和戏剧性；软光来自面积大或靠近主体的光源，阴影边缘柔和，适合人像和细腻质感。阴天、窗边和反光板都能把硬光变软。',
            '不同光源有不同色温：日光、阴影、钨丝灯和混合光会让同一张照片出现冷暖差异。白平衡的目标不是永远“准确”，而是让肤色和环境色符合你的表达。混合光场景下，可以先决定以哪一种光为主，再用局部反射或后期统一色偏。'
          ],
          keyPoints: [
            '软光不等于暗光，硬光也不等于亮光',
            '先统一主光，再处理混色光',
            '肤色是否自然，是判断白平衡的重要参照'
          ]
        }
      ],
      practice: {
        title: '绕主体一圈',
        steps: [
          '选择一个有窗光或户外自然光的静物。',
          '分别在顺光、侧光和逆光位置各拍一张。',
          '比较轮廓、阴影和背景亮度，写下一张最符合你的表达。'
        ],
        checklist: [
          '我能指出主光方向',
          '我能描述阴影是硬还是软',
          '我没有只根据主体亮度判断照片好坏'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Portrait lighting', url: 'https://www.adobe.com/creativecloud/photography/discover/portrait-lighting.html' },
        { name: 'Cambridge in Colour', title: 'Photography Tutorials', url: 'https://www.cambridgeincolour.com/tutorials.htm' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' }
      ]
    },
    {
      id: 'color-language',
      title: '色彩：用主色、对比和饱和度表达情绪',
      category: 'light-color',
      level: '进阶',
      minutes: 8,
      summary: '好的色彩不是颜色越多越好，而是有一个主导色、一个呼应色，以及能够服务情绪的对比关系。',
      objectives: [
        '建立主色、辅助色和点缀色的层级',
        '理解冷暖对比、互补色与邻近色的作用',
        '避免全局饱和度把肤色和细节推坏'
      ],
      sections: [
        {
          heading: '先决定画面的主色',
          paragraphs: [
            '主色决定第一印象：蓝色让画面安静、开阔，暖黄色带来亲密和怀旧，绿色常与自然、生命力相关。主色可以来自环境，也可以来自光线；拍摄时尽量让背景和主体共享一条色彩线索，而不是每个元素都在争抢注意力。',
            '辅助色负责过渡，点缀色负责把视线拉回主体。互补色对比强烈、适合制造张力；邻近色更和谐、适合统一氛围。一个画面通常不需要同时使用所有颜色，减少颜色数量往往比增加滤镜更能建立风格。'
          ],
          keyPoints: [
            '先问主色是什么，再考虑点缀色',
            '互补色制造对比，邻近色制造统一',
            '颜色数量越少，视觉层级越容易读'
          ]
        },
        {
          heading: '饱和度与肤色是底线',
          paragraphs: [
            '饱和度不是“鲜艳度”的同义词。提高全局饱和度会让已经鲜艳的区域先溢出，也会把皮肤推向橙色或红色。更稳妥的做法是分别调整红、橙、黄、蓝等色相，并降低干扰色的饱和度，让主体颜色更突出。',
            '肤色要放在具体光线里判断：暖光下肤色偏暖是合理的，但不应失去层次或出现明显色斑。调色时经常在整体视图和 100% 细节之间切换，避免只在缩略图里追求“浓郁”。'
          ],
          keyPoints: [
            '先降低干扰色，再考虑提高主体色',
            '肤色要保留明暗过渡，不要只看颜色是否鲜艳',
            '局部调整通常比全局拉满更自然'
          ]
        }
      ],
      practice: {
        title: '一张照片的三条色彩路线',
        steps: [
          '选一张颜色丰富的照片，分别做自然、冷暖对比、低饱和三种版本。',
          '每个版本只保留一个主色和一个点缀色。',
          '把三张并排看，选择最符合拍摄意图的一版。'
        ],
        checklist: [
          '我能说出每个版本的主色',
          '我没有让所有颜色同时变鲜艳',
          '我在 100% 下检查了肤色和边缘'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Color in photography', url: 'https://www.adobe.com/creativecloud/photography/discover/color-photography.html' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' },
        { name: 'Canon', title: 'Photography basics', url: 'https://www.canon.co.uk/get-inspired/tips-and-techniques/photography-basics/' }
      ]
    },
    {
      id: 'portrait-practice',
      title: '人像实践：眼神、姿态与背景分离',
      category: 'genre',
      level: '进阶',
      minutes: 10,
      summary: '人像的“好看”来自被摄者的状态、光线的塑形和背景的克制。先把眼神拍对，再谈风格。',
      objectives: [
        '用眼神光和视线方向建立交流感',
        '选择不会抢走主体的背景和服装',
        '用沟通获得自然的姿态而不是僵硬摆拍'
      ],
      sections: [
        {
          heading: '眼睛是视觉锚点',
          paragraphs: [
            '人像中最容易被先看到的通常是眼睛。对焦放在靠近镜头的眼睛，注意眼白、睫毛和眼神光是否清楚。眼神光不必很大，但位置要稳定；窗边、柔光箱或一块浅色反光板都能形成自然的小亮点。',
            '视线方向会改变照片的情绪：看镜头有交流感，看向画外有故事感，低头或闭眼更安静。不要只拍一个方向，可以让被摄者从镜头看向旁边，再回到镜头，抓取中间更自然的一瞬间。'
          ],
          keyPoints: [
            '先确认眼睛合焦和眼神光',
            '视线方向是叙事选择，不是对错题',
            '连拍时关注表情变化，而不只是清晰度'
          ]
        },
        {
          heading: '姿态、服装与背景',
          paragraphs: [
            '姿态不需要复杂。让肩膀、手和头形成不同方向，可以避免正面站立的僵硬；让被摄者做一个小动作，比如整理头发、转身、看向窗外，往往比口头指挥“笑一点”更自然。手要有事可做，但不要挡住脸或关节形成不自然的折角。',
            '服装和背景的任务是支持主体，而不是与主体竞争。背景尽量简洁，避开高反差亮点、电线、路牌和杂乱人群；如果背景无法清理，可以用更浅的景深、改变角度或靠近主体来压缩背景。服装颜色要与肤色和背景形成清楚的分离。'
          ],
          keyPoints: [
            '用动作和方向代替“摆一个姿势”',
            '背景要交代环境，但不能抢主体',
            '靠近主体和改变角度往往比换镜头更有效'
          ]
        }
      ],
      practice: {
        title: '窗边人像三变化',
        steps: [
          '找一扇窗，让被摄者分别面向窗、侧对窗和背对窗。',
          '每个方向拍一张看镜头、一张看画外。',
          '选出眼睛最清楚、背景最干净、姿态最自然的一张。'
        ],
        checklist: [
          '眼睛合焦且有自然眼神光',
          '背景没有抢眼杂物',
          '姿态看起来像正在发生，而不是被摆出来'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Portrait lighting', url: 'https://www.adobe.com/creativecloud/photography/discover/portrait-lighting.html' },
        { name: 'Adobe', title: 'Photo composition', url: 'https://www.adobe.com/creativecloud/photography/discover/photo-composition.html' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' }
      ]
    },
    {
      id: 'landscape-practice',
      title: '风光实践：前景、层次与时间选择',
      category: 'genre',
      level: '进阶',
      minutes: 10,
      summary: '风光照片的深度来自前景、中景和远景的关系，也来自对天气、光线变化和拍摄时机的耐心。',
      objectives: [
        '用前景建立空间入口',
        '在日出日落和天气变化中寻找光线',
        '用景深和水平线保证画面稳定'
      ],
      sections: [
        {
          heading: '给观众一个进入画面的入口',
          paragraphs: [
            '没有前景的风光容易变成一张“明信片式”的远景：主体很远，画面很平。前景可以是一块石头、一丛草、一条路、一片水，它不需要抢眼，但要和远景形成方向关系，把视线带入画面。前景太杂乱时，降低机位或换一个角度，往往能让它只保留轮廓和质感。',
            '中景负责连接，远景负责交代规模。拍摄前先问：前景是什么、主体在哪里、背景如何退后？如果三者都在同一清晰度和同一亮度上，画面会显得拥挤；可以通过距离、焦点和明暗把它们分开。'
          ],
          keyPoints: [
            '前景是入口，不是必须塞满的装饰',
            '前景、中景、远景要有不同的视觉任务',
            '改变机位比后期堆叠更能建立空间'
          ]
        },
        {
          heading: '等光，而不是只等风景',
          paragraphs: [
            '同一座山在正午、阴天和日落时会是完全不同的照片。日出日落前后光线角度低、色温变化快，容易照出地形纹理；阴天适合拍雾、森林和水面，因为反差低、细节多；雨后和风暴前后常出现短暂的空气透视和云层层次。',
            '水平线是风光的骨架。使用网格或电子水平仪确认地平线，但不必机械地把地平线放在正中央：天空有内容时多留天空，地面有引导线时多留地面。拍完检查高光和暗部，避免为了保留天空把地面压成一片黑。'
          ],
          keyPoints: [
            '光线会改变地形的可读性',
            '水平线服务于稳定和重心',
            '先决定天空与地面的主次，再决定比例'
          ]
        }
      ],
      practice: {
        title: '同一风景的三种时间',
        steps: [
          '选一个可以安全到达的固定机位。',
          '分别在顺光、侧光和逆光时段拍同一构图。',
          '比较层次、阴影和色彩，记录你更愿意等待哪一种光。'
        ],
        checklist: [
          '画面有明确的前景入口',
          '地平线稳定且比例有理由',
          '高光和暗部都保留了可用细节'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Landscape photography', url: 'https://www.adobe.com/creativecloud/photography/discover/landscape-photography.html' },
        { name: 'Cambridge in Colour', title: 'Photography Tutorials', url: 'https://www.cambridgeincolour.com/tutorials.htm' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' }
      ]
    },
    {
      id: 'editing-workflow',
      title: '后期工作流：非破坏、先整体后局部',
      category: 'workflow',
      level: '进阶',
      minutes: 9,
      summary: '稳定的后期流程能减少反复试错：先判断曝光和白平衡，再处理对比与色彩，最后做局部和输出锐化。',
      objectives: [
        '建立“整体—局部—输出”的调整顺序',
        '优先使用可撤销、可回退的图层或调整层',
        '知道什么时候该停止调整'
      ],
      sections: [
        {
          heading: '先做全局判断',
          paragraphs: [
            '打开照片后先不要急着加滤镜。先看直方图和主体：曝光是否保住高光，暗部是否有层次，白平衡是否让肤色和环境色可信。全局调整解决的是“底片是否站得住”，局部调整解决的是“注意力放在哪里”，两者顺序颠倒会让后面越修越乱。',
            '对比度、清晰度和去雾都容易过度。对比度提高会让中间调分离，也会压暗阴影；清晰度会强化边缘，也会放大噪点和皮肤纹理；去雾能改善灰蒙，却可能让天空出现不自然的色带。每次只做一个小步，并经常回到整体视图。'
          ],
          keyPoints: [
            '先曝光和白平衡，再对比和色彩',
            '全局调整是地基，局部调整是引导',
            '每做一步都检查高光、暗部和肤色'
          ]
        },
        {
          heading: '用非破坏方式保留退路',
          paragraphs: [
            '调整图层、蒙版和可编辑文字比直接涂改原像素更适合反复修改。局部提亮、压暗、降低干扰色时，先建立蒙版再调整参数；需要保留原始质感时，降低图层不透明度或强度，而不是一次拉到最满。',
            '最后再做输出锐化。屏幕和输出尺寸不同，锐化强度也要变化；先确定交付尺寸，再检查边缘、文字和噪点。好的后期不是把所有滑块推到极致，而是让观看者只注意到照片本身。'
          ],
          keyPoints: [
            '保留原图和可回退的编辑步骤',
            '局部调整要服务于视觉重点',
            '输出前按实际尺寸检查锐化'
          ]
        }
      ],
      practice: {
        title: '一张照片的六步流程',
        steps: [
          '先校正曝光和白平衡，并保留原始文件。',
          '调整对比度与色彩，但每次只动一个变量。',
          '用蒙版完成一处局部引导，最后按输出尺寸锐化。'
        ],
        checklist: [
          '我能说明每一步解决什么问题',
          '我保留了可回退的版本',
          '我在 100% 和整体视图都检查过'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Photography basics', url: 'https://www.adobe.com/creativecloud/photography/basics.html' },
        { name: 'Cambridge in Colour', title: 'Understanding Histograms', url: 'https://www.cambridgeincolour.com/tutorials/histograms1.htm' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' }
      ]
    },
    {
      id: 'export-backup',
      title: '导出与备份：把好照片安全地交出去',
      category: 'workflow',
      level: '入门',
      minutes: 7,
      summary: '导出不是简单点一下“保存”。尺寸、色彩空间、压缩质量和备份策略决定照片在别的设备上是否仍然可靠。',
      objectives: [
        '根据用途选择尺寸、格式和压缩质量',
        '区分母版、分享版和打印版',
        '建立至少两份独立位置的备份'
      ],
      sections: [
        {
          heading: '先明确交付场景',
          paragraphs: [
            '社交媒体、聊天分享、网页和打印对尺寸与压缩的要求不同。分享版通常需要缩小尺寸并控制文件大小；打印版要保留足够像素、确认色彩空间和输出锐化；母版则应保留最大信息和可编辑工程，不拿分享版当唯一存档。',
            'JPEG 适合通用分享，PNG 适合需要透明或无损细节的画面，TIFF/PSD 等项目格式适合继续编辑。导出前确认长宽比和裁切，避免平台自动压缩后主体被切掉；导出后再打开检查一次，确认颜色、文字和边缘没有异常。'
          ],
          keyPoints: [
            '母版、分享版、打印版分开保存',
            '先确定用途，再决定尺寸和格式',
            '导出后重新打开检查一次'
          ]
        },
        {
          heading: '备份不是复制一份到同一个地方',
          paragraphs: [
            '可靠的备份至少要有两份独立介质，并保留一个异地或云端副本。可以遵循“原始文件 + 可编辑工程 + 最终导出”三层结构，给文件夹和版本加上日期或用途，避免把“最终版_最终版_真的最终版”当成版本管理。',
            '删除前先确认备份可读，定期抽查恢复一张照片。备份的价值不在于文件数量，而在于需要时真的能找回来。对于重要拍摄，保留原始存储卡或相机文件直到完成第一次完整备份。'
          ],
          keyPoints: [
            '至少两份独立介质，最好有一份异地',
            '原始文件、工程和导出件分层保存',
            '定期抽查恢复，而不是只确认文件存在'
          ]
        }
      ],
      practice: {
        title: '做一套三版本交付',
        steps: [
          '为同一张照片分别导出母版、分享版和打印版。',
          '用清晰的文件名标明用途和尺寸。',
          '把原始文件、工程和导出件放入三个有明确命名的位置。'
        ],
        checklist: [
          '我知道每个版本给谁用',
          '我重新打开检查过导出文件',
          '我至少有一份独立位置的备份'
        ]
      },
      references: [
        { name: 'Adobe', title: 'Photography basics', url: 'https://www.adobe.com/creativecloud/photography/basics.html' },
        { name: 'Canon', title: 'Photography basics', url: 'https://www.canon.co.uk/get-inspired/tips-and-techniques/photography-basics/' },
        { name: 'Nikon', title: 'Nikon School', url: 'https://www.nikonusa.com/learn-and-explore/nikon-school/index.page' }
      ]
    }
  ];

  const tutorialExamples = {
    'exposure-triangle': {
      src: 'assets/tutorials/exposure-triangle.svg',
      alt: '偏暗的室内练习照片，亮窗高光与暗室形成反差',
      caption: '示例刻意偏暗：先看亮窗是否保留层次，再判断暗部需要提亮多少。'
    },
    'focus-and-depth': {
      src: 'assets/tutorials/focus-and-depth.svg',
      alt: '清晰侧脸前景与多层圆形散景背景',
      caption: '焦点落在靠近镜头的眼睛，远处圆形高光随距离逐层虚化。'
    },
    'composition-foundations': {
      src: 'assets/tutorials/composition-foundations.svg',
      alt: '道路引导线通向三分线交点处的人物',
      caption: '道路把视线带向三分点的人物，画面边缘保持干净。'
    },
    'light-direction-quality': {
      src: 'assets/tutorials/light-direction-quality.svg',
      alt: '左上方侧光照亮静物，右侧形成渐变阴影',
      caption: '观察亮面、过渡和阴影三个区域，侧光让体积和质感更容易被看见。'
    },
    'color-language': {
      src: 'assets/tutorials/color-language.svg',
      alt: '青蓝主色、暖橙强调色和中性灰组成的色彩关系图',
      caption: '青蓝建立整体基调，暖橙承担视觉强调，中性灰留出呼吸空间。'
    },
    'portrait-practice': {
      src: 'assets/tutorials/portrait-practice.svg',
      alt: '眼睛带清晰眼神光、背景与轮廓分离的人像',
      caption: '先确认眼睛合焦与眼神光，再用背景明暗和色彩分离主体轮廓。'
    },
    'landscape-practice': {
      src: 'assets/tutorials/landscape-practice.svg',
      alt: '前景岩石、中景湖面、远景山脉与天空构成的风光',
      caption: '前景、中景、远景和天空各有职责，先找入口，再安排层次。'
    },
    'editing-workflow': {
      src: 'assets/tutorials/editing-workflow.svg',
      alt: '原片与调整后分屏对比，以及非破坏调整图层栈',
      caption: '原片像素始终保留，亮度、颜色和局部修改分别放在可关闭的调整层中。'
    },
    'export-backup': {
      src: 'assets/tutorials/export-backup.svg',
      alt: '原始文件、可编辑工程、交付导出连接两份独立备份介质',
      caption: '原始文件、工程和交付件分层保存，并至少保留两份独立备份。'
    }
  };

  const tutorialAssertions = {
    'exposure-triangle': [
      { type: 'min', path: 'metrics.exposureErrorStops', expected: -0.65, issueCode: 'exposure_dark', message: '画面偏暗超过约 0.65 EV，请先提亮并检查高光。' },
      { type: 'max', path: 'metrics.highlightClip', expected: 0.06, issueCode: 'highlight_clip', message: '高光溢出比例超过 6%，请降低高光并保留窗边层次。' }
    ],
    'focus-and-depth': [
      { type: 'min', path: 'metrics.sharpness', expected: 45, issueCode: 'defocus', message: '主体清晰度不足，请检查眼睛或文字边缘是否合焦。' }
    ],
    'composition-foundations': [
      { type: 'min', path: 'metrics.composition', expected: 45, issueCode: 'composition', message: '视觉重心靠近边缘，请重新取景或裁掉干扰。' }
    ],
    'light-direction-quality': [
      { type: 'max', path: 'metrics.highlightClip', expected: 0.08, issueCode: 'highlight_clip', message: '亮面高光溢出超过 8%，侧光层次已经丢失。' },
      { type: 'max', path: 'metrics.shadowClip', expected: 0.10, issueCode: 'shadow_clip', message: '阴影死黑超过 10%，请提亮阴影并检查噪点。' }
    ],
    'color-language': [
      { type: 'max', path: 'metrics.highlightClip', expected: 0.08, issueCode: 'highlight_clip', message: '高光溢出会冲淡主色与强调色，请先收回高光。' },
      { type: 'max', path: 'metrics.shadowClip', expected: 0.10, issueCode: 'shadow_clip', message: '阴影死黑会淹没颜色层次，请恢复暗部色彩。' }
    ],
    'portrait-practice': [
      { type: 'min', path: 'metrics.sharpness', expected: 45, issueCode: 'defocus', message: '人像细节不足，请优先检查眼睛是否合焦。' },
      { type: 'max', path: 'metrics.highlightClip', expected: 0.08, issueCode: 'highlight_clip', message: '脸部或眼神光高光溢出，请压低曝光保护肤色。' }
    ],
    'landscape-practice': [
      { type: 'min', path: 'metrics.composition', expected: 45, issueCode: 'composition', message: '主体或地平线视觉重心不稳，请检查前景与边缘。' },
      { type: 'max', path: 'metrics.highlightClip', expected: 0.08, issueCode: 'highlight_clip', message: '天空或水面高光溢出，请保护亮部层次。' }
    ],
    'editing-workflow': [
      { type: 'min', path: 'metrics.exposureErrorStops', expected: -0.75, issueCode: 'exposure_dark', message: '整体曝光偏暗超过约 0.75 EV，请先做全局明暗校正。' },
      { type: 'max', path: 'metrics.highlightClip', expected: 0.06, issueCode: 'highlight_clip', message: '全局调整压出了高光溢出，请回退或恢复高光。' }
    ],
    'export-backup': [
      { type: 'max', path: 'metrics.highlightClip', expected: 0.08, issueCode: 'highlight_clip', message: '导出前仍有过曝区域，请先完成高光检查。' },
      { type: 'max', path: 'metrics.shadowClip', expected: 0.10, issueCode: 'shadow_clip', message: '导出前仍有死黑区域，请确认这是创作意图。' }
    ]
  };

  for (const tutorial of tutorials) {
    tutorial.example = tutorialExamples[tutorial.id];
    tutorial.evaluation = { assertions: tutorialAssertions[tutorial.id] };
  }

  return {
    version: '1.0.0',
    title: 'PhotoStudio 摄影教程',
    description: '原创整理的中文摄影基础、构图、光线、题材与后期工作流教程。',
    categories,
    tutorials
  };
});
