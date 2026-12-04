#!/usr/bin/env python3
"""
NovaNAS Fitness & Diet Manager v2 — Keep + Boohee + Hevy + Apple Fitness inspired
Beginner-Friendly Home Coach, Guided Workout Player, 16:8 Fasting, Muscle Heatmap & AI Planner.
Zero external dependencies (Python stdlib only). Private data stored in fitness_data.json (chmod 600).
"""

import csv
import datetime
import io
import json
import os
import re
import threading
import time

_FIT_LOCK = threading.Lock()

ACTIVITY_FACTORS = {
    "sedentary": 1.2,
    "light": 1.375,
    "moderate": 1.55,
    "active": 1.725,
}

MEAL_TYPES = {
    "breakfast": "早餐",
    "lunch": "午餐",
    "dinner": "晚餐",
    "snack": "加餐",
}

CARDIO_METS = {
    "原地慢跑/跑步": 7.5,
    "跳绳": 10.0,
    "居家跟练操/帕梅拉": 6.5,
    "HIIT 高强度间歇": 8.5,
    "快走": 4.2,
    "骑行/动感单车": 6.8,
    "开合跳/有氧循环": 7.0,
    "拉伸/瑜伽": 2.8,
    "游泳": 7.5,
}

# 薄荷风格：52+ 中国高频健身/便利店/外卖直观份量食物库（含红绿灯评级 green/yellow/red）
BUILTIN_FOOD_LIBRARY = [
    # 优质蛋白（绿灯主力）
    {"id": "bf_egg", "name": "水煮鸡蛋", "unit": "1个", "cat": "蛋白", "light": "green", "kcal": 72, "protein": 6.3, "carbs": 0.6, "fat": 4.8},
    {"id": "bf_eggwhite", "name": "鸡蛋白（去蛋黄）", "unit": "2个", "cat": "蛋白", "light": "green", "kcal": 34, "protein": 7.2, "carbs": 0.5, "fat": 0.1},
    {"id": "bf_chicken", "name": "鸡胸肉（熟/即食）", "unit": "1掌心/150g", "cat": "蛋白", "light": "green", "kcal": 198, "protein": 37.0, "carbs": 0.0, "fat": 4.2},
    {"id": "bf_chickenleg", "name": "去皮鸡腿肉（烤/卤）", "unit": "1只/150g", "cat": "蛋白", "light": "green", "kcal": 220, "protein": 32.0, "carbs": 1.0, "fat": 9.0},
    {"id": "bf_beef", "name": "瘦牛肉（卤/煎）", "unit": "1掌心/150g", "cat": "蛋白", "light": "green", "kcal": 225, "protein": 33.0, "carbs": 0.5, "fat": 9.0},
    {"id": "bf_shrimp", "name": "白灼虾仁", "unit": "100g", "cat": "蛋白", "light": "green", "kcal": 95, "protein": 20.0, "carbs": 0.8, "fat": 1.0},
    {"id": "bf_fish", "name": "龙利鱼/巴沙鱼", "unit": "150g", "cat": "蛋白", "light": "green", "kcal": 135, "protein": 24.0, "carbs": 0.0, "fat": 3.8},
    {"id": "bf_salmon", "name": "煎三文鱼", "unit": "120g", "cat": "蛋白", "light": "green", "kcal": 245, "protein": 24.5, "carbs": 0.0, "fat": 15.5},
    {"id": "bf_whey", "name": "乳清蛋白粉", "unit": "1勺/30g", "cat": "蛋白", "light": "green", "kcal": 120, "protein": 24.0, "carbs": 2.5, "fat": 1.5},
    {"id": "bf_milk", "name": "纯牛奶", "unit": "1盒/250ml", "cat": "蛋白", "light": "green", "kcal": 150, "protein": 8.0, "carbs": 12.0, "fat": 8.0},
    {"id": "bf_skimmilk", "name": "脱脂牛奶", "unit": "1盒/250ml", "cat": "蛋白", "light": "green", "kcal": 85, "protein": 8.5, "carbs": 12.0, "fat": 0.3},
    {"id": "bf_soymilk", "name": "无糖豆浆", "unit": "1杯/300ml", "cat": "蛋白", "light": "green", "kcal": 90, "protein": 9.0, "carbs": 4.5, "fat": 4.0},
    {"id": "bf_yogurt", "name": "无糖希腊酸奶", "unit": "1杯/150g", "cat": "蛋白", "light": "green", "kcal": 115, "protein": 12.0, "carbs": 6.0, "fat": 4.5},
    {"id": "bf_tofu", "name": "北豆腐/老豆腐", "unit": "1块/150g", "cat": "蛋白", "light": "green", "kcal": 145, "protein": 15.0, "carbs": 3.5, "fat": 7.5},
    {"id": "bf_porklean", "name": "瘦猪肉（里脊）", "unit": "150g", "cat": "蛋白", "light": "yellow", "kcal": 215, "protein": 30.0, "carbs": 0.5, "fat": 10.0},
    # 主食碳水
    {"id": "bf_rice", "name": "白米饭", "unit": "1小碗/150g", "cat": "主食", "light": "yellow", "kcal": 175, "protein": 3.8, "carbs": 38.5, "fat": 0.4},
    {"id": "bf_brownrice", "name": "糙米/杂粮饭", "unit": "1小碗/150g", "cat": "主食", "light": "green", "kcal": 168, "protein": 4.5, "carbs": 35.0, "fat": 1.2},
    {"id": "bf_oats", "name": "纯燕麦片", "unit": "40g干重", "cat": "主食", "light": "green", "kcal": 150, "protein": 5.5, "carbs": 26.0, "fat": 2.8},
    {"id": "bf_wwbread", "name": "全麦面包", "unit": "2片/70g", "cat": "主食", "light": "green", "kcal": 170, "protein": 6.8, "carbs": 31.0, "fat": 2.2},
    {"id": "bf_sweetpot", "name": "蒸红薯/紫薯", "unit": "1个中等/200g", "cat": "主食", "light": "green", "kcal": 172, "protein": 3.2, "carbs": 40.0, "fat": 0.3},
    {"id": "bf_corn", "name": "甜玉米", "unit": "1根", "cat": "主食", "light": "green", "kcal": 165, "protein": 5.0, "carbs": 34.0, "fat": 1.8},
    {"id": "bf_buckwheat", "name": "荞麦面（熟）", "unit": "1碗", "cat": "主食", "light": "green", "kcal": 210, "protein": 8.0, "carbs": 42.0, "fat": 1.2},
    {"id": "bf_mantou", "name": "馒头/花卷", "unit": "1个/100g", "cat": "主食", "light": "yellow", "kcal": 225, "protein": 7.0, "carbs": 47.0, "fat": 1.0},
    {"id": "bf_baozi", "name": "鲜肉大包", "unit": "1个", "cat": "主食", "light": "yellow", "kcal": 240, "protein": 9.0, "carbs": 34.0, "fat": 7.5},
    # 蔬果与健康脂肪
    {"id": "bf_broccoli", "name": "白灼西兰花/时蔬", "unit": "1盘/200g", "cat": "蔬果", "light": "green", "kcal": 70, "protein": 5.0, "carbs": 10.0, "fat": 1.5},
    {"id": "bf_spinach", "name": "清炒青菜/生菜", "unit": "1盘", "cat": "蔬果", "light": "green", "kcal": 85, "protein": 3.0, "carbs": 7.0, "fat": 5.0},
    {"id": "bf_cucumber", "name": "黄瓜/大番茄", "unit": "1根/个", "cat": "蔬果", "light": "green", "kcal": 30, "protein": 1.2, "carbs": 6.0, "fat": 0.2},
    {"id": "bf_banana", "name": "香蕉", "unit": "1根", "cat": "蔬果", "light": "green", "kcal": 105, "protein": 1.3, "carbs": 27.0, "fat": 0.3},
    {"id": "bf_apple", "name": "苹果", "unit": "1个中等", "cat": "蔬果", "light": "green", "kcal": 95, "protein": 0.5, "carbs": 25.0, "fat": 0.3},
    {"id": "bf_berries", "name": "蓝莓/草莓", "unit": "1小盒/125g", "cat": "蔬果", "light": "green", "kcal": 65, "protein": 1.0, "carbs": 15.0, "fat": 0.4},
    {"id": "bf_avocado", "name": "牛油果", "unit": "半个", "cat": "脂肪", "light": "green", "kcal": 120, "protein": 1.5, "carbs": 6.0, "fat": 11.0},
    {"id": "bf_nuts", "name": "每日原味坚果", "unit": "1小把/20g", "cat": "脂肪", "light": "yellow", "kcal": 122, "protein": 3.5, "carbs": 4.0, "fat": 10.5},
    # 便利店 / 外卖 / 家常高频餐食
    {"id": "bf_tomatoegg", "name": "番茄炒蛋", "unit": "1盘家常", "cat": "餐食", "light": "yellow", "kcal": 240, "protein": 13.0, "carbs": 11.0, "fat": 16.0},
    {"id": "bf_salad", "name": "轻食鸡胸肉能量碗", "unit": "1份", "cat": "餐食", "light": "green", "kcal": 430, "protein": 34.0, "carbs": 42.0, "fat": 12.0},
    {"id": "bf_sandwich", "name": "便利店鸡肉蛋三明治", "unit": "1个", "cat": "餐食", "light": "green", "kcal": 310, "protein": 20.0, "carbs": 34.0, "fat": 10.0},
    {"id": "bf_onigiri", "name": "全家/7-11 鸡肉饭团", "unit": "1个", "cat": "餐食", "light": "yellow", "kcal": 215, "protein": 8.0, "carbs": 38.0, "fat": 3.5},
    {"id": "bf_shaxian", "name": "沙县鸡腿饭（去皮少饭）", "unit": "1份", "cat": "餐食", "light": "green", "kcal": 520, "protein": 34.0, "carbs": 62.0, "fat": 14.0},
    {"id": "bf_malatang", "name": "麻辣烫（清汤多菜+肉+豆腐）", "unit": "1碗", "cat": "餐食", "light": "green", "kcal": 460, "protein": 30.0, "carbs": 45.0, "fat": 15.0},
    {"id": "bf_hmj", "name": "黄焖鸡米饭（去皮少汤）", "unit": "1份", "cat": "餐食", "light": "yellow", "kcal": 620, "protein": 32.0, "carbs": 74.0, "fat": 20.0},
    {"id": "bf_beefnoodle", "name": "清汤牛肉面", "unit": "1碗", "cat": "餐食", "light": "yellow", "kcal": 540, "protein": 24.0, "carbs": 78.0, "fat": 14.0},
    {"id": "bf_jianbing", "name": "煎饼果子（少酱不加薄脆）", "unit": "1个", "cat": "餐食", "light": "yellow", "kcal": 420, "protein": 15.0, "carbs": 56.0, "fat": 14.0},
    {"id": "bf_friedrice", "name": "蛋炒饭/盖浇饭", "unit": "1份", "cat": "餐食", "light": "red", "kcal": 760, "protein": 18.0, "carbs": 95.0, "fat": 32.0},
    {"id": "bf_burger", "name": "快餐鸡腿堡（去酱）", "unit": "1个", "cat": "餐食", "light": "yellow", "kcal": 430, "protein": 23.0, "carbs": 44.0, "fat": 18.0},
    # 咖啡饮品与零食
    {"id": "bf_americano", "name": "冰美式/黑咖啡", "unit": "1杯", "cat": "饮品", "light": "green", "kcal": 8, "protein": 0.3, "carbs": 1.0, "fat": 0.0},
    {"id": "bf_latte", "name": "无糖拿铁", "unit": "1中杯", "cat": "饮品", "light": "green", "kcal": 130, "protein": 7.0, "carbs": 11.0, "fat": 6.5},
    {"id": "bf_coconutlatte", "name": "生椰拿铁（不额外加糖）", "unit": "1中杯", "cat": "饮品", "light": "yellow", "kcal": 210, "protein": 3.0, "carbs": 22.0, "fat": 12.0},
    {"id": "bf_milktea", "name": "常规奶茶（半糖去冰）", "unit": "1中杯", "cat": "饮品", "light": "red", "kcal": 340, "protein": 4.0, "carbs": 54.0, "fat": 12.0},
    {"id": "bf_zerocola", "name": "无糖可乐/气泡水", "unit": "1罐", "cat": "饮品", "light": "green", "kcal": 0, "protein": 0.0, "carbs": 0.0, "fat": 0.0},
    {"id": "bf_konjac", "name": "低脂魔芋爽/鸡胸肉肠", "unit": "1包/根", "cat": "蛋白", "light": "green", "kcal": 65, "protein": 8.0, "carbs": 4.0, "fat": 1.8},
]

# 一键整餐套餐（小白零思考跟吃）
MEAL_COMBOS = [
    {
        "id": "combo_bf_fast",
        "name": "快手高蛋白早餐",
        "meal_type": "breakfast",
        "desc": "2 个水煮蛋 + 1 盒纯牛奶 + 2 片全麦面包（5 分钟搞定）",
        "items": [
            {"name": "水煮鸡蛋", "portion": "2个", "kcal": 144, "protein": 12.6, "carbs": 1.2, "fat": 9.6, "light": "green"},
            {"name": "纯牛奶", "portion": "1盒/250ml", "kcal": 150, "protein": 8.0, "carbs": 12.0, "fat": 8.0, "light": "green"},
            {"name": "全麦面包", "portion": "2片", "kcal": 170, "protein": 6.8, "carbs": 31.0, "fat": 2.2, "light": "green"},
        ],
    },
    {
        "id": "combo_lunch_cut",
        "name": "减脂打工人午餐",
        "meal_type": "lunch",
        "desc": "鸡胸肉 150g + 杂粮/米饭 1 碗 + 白灼西兰花 1 盘（高饱腹低油）",
        "items": [
            {"name": "鸡胸肉（熟）", "portion": "1掌心/150g", "kcal": 198, "protein": 37.0, "carbs": 0.0, "fat": 4.2, "light": "green"},
            {"name": "糙米/杂粮饭", "portion": "1小碗/150g", "kcal": 168, "protein": 4.5, "carbs": 35.0, "fat": 1.2, "light": "green"},
            {"name": "白灼西兰花/时蔬", "portion": "1盘", "kcal": 70, "protein": 5.0, "carbs": 10.0, "fat": 1.5, "light": "green"},
        ],
    },
    {
        "id": "combo_dinner_light",
        "name": "便利店控卡晚餐",
        "meal_type": "dinner",
        "desc": "即食鸡胸肉/虾仁 + 蒸红薯 1 个 + 黄瓜番茄",
        "items": [
            {"name": "白灼虾仁", "portion": "150g", "kcal": 142, "protein": 30.0, "carbs": 1.2, "fat": 1.5, "light": "green"},
            {"name": "蒸红薯/紫薯", "portion": "1个中等", "kcal": 172, "protein": 3.2, "carbs": 40.0, "fat": 0.3, "light": "green"},
            {"name": "黄瓜/大番茄", "portion": "1根/个", "kcal": 30, "protein": 1.2, "carbs": 6.0, "fat": 0.2, "light": "green"},
        ],
    },
    {
        "id": "combo_post_wk",
        "name": "居家练后黄金补给",
        "meal_type": "snack",
        "desc": "1 勺乳清蛋白粉 + 1 根香蕉（快速补蛋白和糖原）",
        "items": [
            {"name": "乳清蛋白粉", "portion": "1勺/30g", "kcal": 120, "protein": 24.0, "carbs": 2.5, "fat": 1.5, "light": "green"},
            {"name": "香蕉", "portion": "1根", "kcal": 105, "protein": 1.3, "carbs": 27.0, "fat": 0.3, "light": "green"},
        ],
    },
]

# 28+ 居家动作库（热身 / 力量 / 有氧 / 拉伸，含是否按秒计时、部位、动作要领与呼吸口诀）
EXERCISE_GUIDES = {
    # 热身激活
    "肩关节环绕热身": {
        "group": "热身", "equip": "徒手", "timed": True,
        "cue": "双臂侧平举，小幅度画圈逐渐加大，前后各一半时间，充分润滑肩关节避免推举/俯卧撑受伤。",
        "breath": "全程自然平稳呼吸",
    },
    "猫牛式脊柱激活": {
        "group": "热身", "equip": "瑜伽垫", "timed": True,
        "cue": "四足跪姿，吸气抬头塌腰伸展胸腔（牛式），吐气低头弓背顶高脊柱（猫式），动作慢而连贯。",
        "breath": "伸展吸气，弓背吐气",
    },
    "动态抱膝提腿": {
        "group": "热身", "equip": "徒手", "timed": True,
        "cue": "站姿交替将一侧膝盖拉向胸口停留 1 秒，保持站立腿微屈稳定，激活髋关节与臀部。",
        "breath": "抬腿抱膝时吐气",
    },
    # 下肢 / 臀腿
    "徒手深蹲": {
        "group": "下肢", "equip": "徒手", "timed": False,
        "cue": "双脚与肩同宽、脚尖微外展 15°，像向后坐椅子一样下蹲至大腿接近平行地面，膝盖朝脚尖方向不内扣。",
        "breath": "下蹲吸气，起身发力吐气",
    },
    "交替箭步蹲": {
        "group": "下肢", "equip": "徒手", "timed": False,
        "cue": "向前迈一大步垂直下蹲，前后膝盖约呈 90°，前膝不超过脚尖过多，上身保持直立不前扑。",
        "breath": "下蹲吸气，蹬地还原吐气",
    },
    "靠墙静蹲": {
        "group": "下肢", "equip": "徒手", "timed": True,
        "cue": "背部紧贴墙面，双脚前移至小腿垂直地面，大腿与地面呈 90°~110°（膝盖不适可蹲浅一点），强化股四头肌护膝。",
        "breath": "保持均匀腹式呼吸，切忌憋气",
    },
    "臀桥": {
        "group": "臀腿", "equip": "瑜伽垫", "timed": False,
        "cue": "仰卧屈膝脚跟踩地，臀部发力向上顶至肩-髋-膝成直线，最高点夹紧臀部停顿 1 秒，不要用腰猛拱。",
        "breath": "顶起吐气，缓慢下放吸气",
    },
    "高脚杯哑铃深蹲": {
        "group": "下肢", "equip": "哑铃", "timed": False,
        "cue": "双手捧一只哑铃贴紧胸前，挺胸收腹下蹲，重心落在足中后部，起身时脚跟发力推起。",
        "breath": "下蹲吸气，站起吐气",
    },
    "哑铃罗马尼亚硬拉": {
        "group": "臀腿", "equip": "哑铃", "timed": False,
        "cue": "双脚与髋同宽膝盖微屈锁死，保持背部绝对平直，臀部向后推使哑铃贴大腿前侧滑至小腿中段，感受大腿后侧拉伸后夹臀站起。",
        "breath": "俯身吸气，夹臀起身吐气",
    },
    # 胸部
    "跪姿俯卧撑": {
        "group": "胸部", "equip": "瑜伽垫", "timed": False,
        "cue": "双膝着地，双手略宽于肩，大臂与身体约呈 45° 角而非一字张开；核心收紧别塌腰。",
        "breath": "下放吸气，推起吐气",
    },
    "上斜推墙/扶桌俯卧撑": {
        "group": "胸部", "equip": "徒手", "timed": False,
        "cue": "双手撑在稳固桌沿或墙面，角度越高越轻松，极适合零基础建立胸部发力感，身体保持笔直。",
        "breath": "靠近桌面吸气，推起吐气",
    },
    "标准俯卧撑": {
        "group": "胸部", "equip": "徒手", "timed": False,
        "cue": "头肩髋踝成一条直线，手肘向斜后方约 45° 弯曲，胸口贴近地面后推起，避免耸肩借力。",
        "breath": "下放吸气，推起吐气",
    },
    "哑铃地板卧推": {
        "group": "胸部", "equip": "哑铃", "timed": False,
        "cue": "仰卧屈膝双脚踩实，大臂贴近地面即停顿发力上推，手肘微内收约 45°，保护肩关节。",
        "breath": "下放吸气，上推吐气",
    },
    # 背部
    "毛巾俯卧划船": {
        "group": "背部", "equip": "毛巾", "timed": False,
        "cue": "俯卧双手抓紧毛巾两端向外拉紧，屈肘将毛巾向胸口方向拉回并用力夹紧肩胛骨，激活背部发力感。",
        "breath": "向后拉吐气，伸直吸气",
    },
    "W-Y-T 俯卧背展": {
        "group": "背部", "equip": "瑜伽垫", "timed": False,
        "cue": "俯卧胸口微离地，双臂依次摆成 W、Y、T 字母姿势并夹紧肩胛骨，极度适合改善久坐圆肩驼背。",
        "breath": "抬臂夹背吐气，还原吸气",
    },
    "超人式背伸展": {
        "group": "背部", "equip": "瑜伽垫", "timed": False,
        "cue": "俯卧在垫上，同时缓慢抬起双臂与双腿，感受上背与后腰收紧，眼睛看垫面保持颈椎中立。",
        "breath": "抬起吐气，放下吸气",
    },
    "单臂哑铃俯身划船": {
        "group": "背部", "equip": "哑铃", "timed": False,
        "cue": "一手撑稳椅面/床沿，背部挺直，用手肘带动哑铃向髋部（裤兜方向）拉起，而非垂直往腋下拉。",
        "breath": "拉起吐气，慢放吸气",
    },
    # 肩部 & 手臂
    "哑铃肩推": {
        "group": "肩部", "equip": "哑铃", "timed": False,
        "cue": "坐姿或站姿核心收紧，大臂在身体略前方约 30° 向上推举，不要靠后仰借力，下放至耳垂高度。",
        "breath": "上推吐气，下放吸气",
    },
    "哑铃侧平举": {
        "group": "肩部", "equip": "哑铃", "timed": False,
        "cue": "手肘微屈，用肩中束带动哑铃向两侧抬至与肩同高即可，切忌耸肩斜方肌代偿，小重量慢做更有效。",
        "breath": "抬起吐气，慢放吸气",
    },
    "哑铃二头弯举": {
        "group": "手臂", "equip": "哑铃", "timed": False,
        "cue": "大臂贴紧身体两侧保持固定，仅靠小臂弯曲举起哑铃，顶峰停顿 1 秒后缓慢下放，不晃动身体。",
        "breath": "举起吐气，慢放吸气",
    },
    "扶椅三头臂屈伸": {
        "group": "手臂", "equip": "稳固椅面", "timed": False,
        "cue": "背对稳固椅面双手撑边，屈膝降低难度，手肘向正后方弯曲下放，不要耸肩，推起感受大臂后侧发力。",
        "breath": "下放吸气，推起吐气",
    },
    # 核心
    "平板支撑": {
        "group": "核心", "equip": "瑜伽垫", "timed": True,
        "cue": "手肘在肩膀正下方，收腹夹臀不塌腰也不撅屁股，保持均匀自然呼吸，切忌憋气。",
        "breath": "全程保持平稳浅呼吸",
    },
    "死虫式核心控制": {
        "group": "核心", "equip": "瑜伽垫", "timed": False,
        "cue": "仰卧屈膝抬腿 90° 双臂竖直上举，下腰死死贴紧地面，交替缓慢伸展对侧手脚，护腰练深层核心神技。",
        "breath": "手脚伸展时慢吐气，收回吸气",
    },
    "卷腹": {
        "group": "核心", "equip": "瑜伽垫", "timed": False,
        "cue": "下背部始终贴地，用腹部力量把肩胛骨卷离地面即可，双手轻扶耳侧切忌抱头猛掰脖子。",
        "breath": "卷起吐气，还原吸气",
    },
    "登山跑": {
        "group": "核心", "equip": "瑜伽垫", "timed": True,
        "cue": "双手撑地于肩正下方，交替将膝盖拉向胸口，保持臀部稳定不要左右大幅晃动。",
        "breath": "均匀节奏呼吸，不要憋气",
    },
    "俄罗斯转体": {
        "group": "核心", "equip": "瑜伽垫", "timed": False,
        "cue": "坐姿屈膝脚跟着地（进阶可悬空），上身微后仰挺胸，用腹斜肌带动双肩左右转动而非只甩手臂。",
        "breath": "每次转向一侧时吐气",
    },
    # 有氧 / 燃脂
    "开合跳": {
        "group": "有氧", "equip": "徒手", "timed": True,
        "cue": "前脚掌轻盈着地缓冲，膝盖微屈不锁死；怕扰民可改「无跳跃侧迈开合」，燃脂同样有效。",
        "breath": "每 2 次开合自然呼吸一次",
    },
    "原地高抬腿": {
        "group": "有氧", "equip": "徒手", "timed": True,
        "cue": "核心收紧上身微前倾，膝盖尽量抬至髋部高度，前脚掌轻落地减少膝盖冲击。",
        "breath": "保持均匀短促节奏呼吸",
    },
    "简化波比跳": {
        "group": "有氧", "equip": "徒手", "timed": False,
        "cue": "小白无跳版：下蹲→双手撑地向后迈成平板→迈回深蹲→站直举手，全程零冲击不扰民。",
        "breath": "起身伸展时吐气",
    },
    # 练后拉伸
    "婴儿式背部放松": {
        "group": "拉伸", "equip": "瑜伽垫", "timed": True,
        "cue": "跪姿臀部坐向脚跟，双臂向前充分伸展，额头轻点垫面，深呼吸放松下背与肩颈。",
        "breath": "深吸慢吐，每次吐气下沉放松",
    },
    "大腿前侧与髋部拉伸": {
        "group": "拉伸", "equip": "徒手", "timed": True,
        "cue": "单手扶墙，另一手向后拉住同侧脚背贴近臀部，左右各半程，缓解深蹲后的腿部紧绷。",
        "breath": "缓慢深呼吸，勿弹震拉扯",
    },
}

# 5 套居家开箱即用新手课表（均含热身 + 主训 + 拉伸完整闭环）
BUILTIN_WORKOUT_PLANS = [
    {
        "id": "home_zero_full",
        "name": "居家零器械 · 全身激活（小白首选）",
        "level": "零基础推荐",
        "desc": "热身 + 全身主训 + 拉伸 25 分钟闭环，无需任何器械，在家安心建立运动习惯。",
        "duration_min": 25,
        "est_kcal": 185,
        "exercises": [
            {"name": "肩关节环绕热身", "group": "热身", "rest_sec": 20, "timed": True, "sets": [{"weight": 0, "reps": 40, "done": False}]},
            {"name": "徒手深蹲", "group": "下肢", "rest_sec": 60, "timed": False, "sets": [{"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}]},
            {"name": "跪姿俯卧撑", "group": "胸部", "rest_sec": 60, "timed": False, "sets": [{"weight": 0, "reps": 10, "done": False}, {"weight": 0, "reps": 10, "done": False}, {"weight": 0, "reps": 10, "done": False}]},
            {"name": "毛巾俯卧划船", "group": "背部", "rest_sec": 45, "timed": False, "sets": [{"weight": 0, "reps": 12, "done": False}, {"weight": 0, "reps": 12, "done": False}, {"weight": 0, "reps": 12, "done": False}]},
            {"name": "臀桥", "group": "臀腿", "rest_sec": 45, "timed": False, "sets": [{"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}]},
            {"name": "平板支撑", "group": "核心", "rest_sec": 45, "timed": True, "sets": [{"weight": 0, "reps": 30, "done": False}, {"weight": 0, "reps": 30, "done": False}]},
            {"name": "婴儿式背部放松", "group": "拉伸", "rest_sec": 15, "timed": True, "sets": [{"weight": 0, "reps": 45, "done": False}]},
        ],
    },
    {
        "id": "home_hiit_core",
        "name": "居家 20 分钟 · 不扰民燃脂 + 核心",
        "level": "减脂刷脂",
        "desc": "高效微汗燃脂循环，无剧烈跑跳不扰楼下，重点紧致腰腹核心。",
        "duration_min": 20,
        "est_kcal": 220,
        "exercises": [
            {"name": "动态抱膝提腿", "group": "热身", "rest_sec": 20, "timed": True, "sets": [{"weight": 0, "reps": 40, "done": False}]},
            {"name": "开合跳", "group": "有氧", "rest_sec": 30, "timed": True, "sets": [{"weight": 0, "reps": 30, "done": False}, {"weight": 0, "reps": 30, "done": False}, {"weight": 0, "reps": 30, "done": False}]},
            {"name": "简化波比跳", "group": "有氧", "rest_sec": 45, "timed": False, "sets": [{"weight": 0, "reps": 10, "done": False}, {"weight": 0, "reps": 10, "done": False}, {"weight": 0, "reps": 10, "done": False}]},
            {"name": "登山跑", "group": "核心", "rest_sec": 45, "timed": True, "sets": [{"weight": 0, "reps": 30, "done": False}, {"weight": 0, "reps": 30, "done": False}, {"weight": 0, "reps": 30, "done": False}]},
            {"name": "死虫式核心控制", "group": "核心", "rest_sec": 40, "timed": False, "sets": [{"weight": 0, "reps": 12, "done": False}, {"weight": 0, "reps": 12, "done": False}]},
            {"name": "婴儿式背部放松", "group": "拉伸", "rest_sec": 15, "timed": True, "sets": [{"weight": 0, "reps": 40, "done": False}]},
        ],
    },
    {
        "id": "home_posture_office",
        "name": "久坐办公族 · 15 分钟体态与肩背修复",
        "level": "体态改善",
        "desc": "专治久坐看电脑导致的圆肩驼背、肩颈僵硬与下背酸痛，每天睡前都能做。",
        "duration_min": 15,
        "est_kcal": 95,
        "exercises": [
            {"name": "猫牛式脊柱激活", "group": "热身", "rest_sec": 20, "timed": True, "sets": [{"weight": 0, "reps": 45, "done": False}]},
            {"name": "W-Y-T 俯卧背展", "group": "背部", "rest_sec": 40, "timed": False, "sets": [{"weight": 0, "reps": 10, "done": False}, {"weight": 0, "reps": 10, "done": False}, {"weight": 0, "reps": 10, "done": False}]},
            {"name": "死虫式核心控制", "group": "核心", "rest_sec": 40, "timed": False, "sets": [{"weight": 0, "reps": 12, "done": False}, {"weight": 0, "reps": 12, "done": False}]},
            {"name": "臀桥", "group": "臀腿", "rest_sec": 40, "timed": False, "sets": [{"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}]},
            {"name": "婴儿式背部放松", "group": "拉伸", "rest_sec": 15, "timed": True, "sets": [{"weight": 0, "reps": 60, "done": False}]},
        ],
    },
    {
        "id": "home_dumbbell_upper",
        "name": "居家哑铃 · 上肢塑形（胸背肩臂）",
        "level": "哑铃进阶",
        "desc": "一对可调哑铃精雕胸背线条与紧致手臂，新手建议从 5~8kg 起步。",
        "duration_min": 32,
        "est_kcal": 230,
        "exercises": [
            {"name": "肩关节环绕热身", "group": "热身", "rest_sec": 20, "timed": True, "sets": [{"weight": 0, "reps": 40, "done": False}]},
            {"name": "哑铃地板卧推", "group": "胸部", "rest_sec": 75, "timed": False, "sets": [{"weight": 8, "reps": 10, "done": False}, {"weight": 8, "reps": 10, "done": False}, {"weight": 8, "reps": 10, "done": False}]},
            {"name": "单臂哑铃俯身划船", "group": "背部", "rest_sec": 60, "timed": False, "sets": [{"weight": 8, "reps": 12, "done": False}, {"weight": 8, "reps": 12, "done": False}, {"weight": 8, "reps": 12, "done": False}]},
            {"name": "哑铃肩推", "group": "肩部", "rest_sec": 60, "timed": False, "sets": [{"weight": 6, "reps": 12, "done": False}, {"weight": 6, "reps": 12, "done": False}, {"weight": 6, "reps": 12, "done": False}]},
            {"name": "哑铃侧平举", "group": "肩部", "rest_sec": 45, "timed": False, "sets": [{"weight": 4, "reps": 12, "done": False}, {"weight": 4, "reps": 12, "done": False}]},
            {"name": "哑铃二头弯举", "group": "手臂", "rest_sec": 45, "timed": False, "sets": [{"weight": 6, "reps": 12, "done": False}, {"weight": 6, "reps": 12, "done": False}, {"weight": 6, "reps": 12, "done": False}]},
        ],
    },
    {
        "id": "home_dumbbell_lower",
        "name": "居家哑铃 · 下肢臀腿与核心",
        "level": "哑铃进阶",
        "desc": "下肢大肌群燃脂效率最高，兼顾护膝稳核心，练完记得充分拉伸。",
        "duration_min": 30,
        "est_kcal": 250,
        "exercises": [
            {"name": "动态抱膝提腿", "group": "热身", "rest_sec": 20, "timed": True, "sets": [{"weight": 0, "reps": 40, "done": False}]},
            {"name": "高脚杯哑铃深蹲", "group": "下肢", "rest_sec": 75, "timed": False, "sets": [{"weight": 8, "reps": 12, "done": False}, {"weight": 8, "reps": 12, "done": False}, {"weight": 8, "reps": 12, "done": False}]},
            {"name": "哑铃罗马尼亚硬拉", "group": "臀腿", "rest_sec": 75, "timed": False, "sets": [{"weight": 8, "reps": 12, "done": False}, {"weight": 8, "reps": 12, "done": False}, {"weight": 8, "reps": 12, "done": False}]},
            {"name": "交替箭步蹲", "group": "下肢", "rest_sec": 60, "timed": False, "sets": [{"weight": 0, "reps": 12, "done": False}, {"weight": 0, "reps": 12, "done": False}]},
            {"name": "卷腹", "group": "核心", "rest_sec": 45, "timed": False, "sets": [{"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}, {"weight": 0, "reps": 15, "done": False}]},
            {"name": "大腿前侧与髋部拉伸", "group": "拉伸", "rest_sec": 15, "timed": True, "sets": [{"weight": 0, "reps": 50, "done": False}]},
        ],
    },
]

# 默认新手居家每周排班（0=周一 .. 6=周日，空字符串表示休息恢复日）
DEFAULT_WEEK_SCHEDULE = {
    "0": "home_zero_full",       # 周一：全身激活
    "1": "",                     # 周二：休息/拉伸
    "2": "home_hiit_core",       # 周三：燃脂核心
    "3": "home_posture_office",  # 周四：体态修复
    "4": "home_zero_full",       # 周五：全身激活
    "5": "",                     # 周六：自由活动/休息
    "6": "",                     # 周日：休息与周复盘
}


def _data_path(base_dir: str) -> str:
    return os.path.join(base_dir, "fitness_data.json")


def today_str() -> str:
    return datetime.date.today().strftime("%Y-%m-%d")


def norm_date(s: str) -> str:
    s = str(s or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
        return s
    return today_str()


def _default_profile() -> dict:
    return {
        "gender": "male",
        "age": 25,
        "height_cm": 175.0,
        "weight_kg": 70.0,
        "activity": "light",
        "goal": "cut",
        "weekly_days": 3,
        "environment": "home",
        "onboarded": False,
        "custom_targets": False,
        "calorie_target": 1950,
        "protein_g": 125,
        "carbs_g": 210,
        "fat_g": 60,
        "water_ml": 2200,
        "exercise_min_target": 25,
    }


def compute_targets(profile: dict) -> dict:
    gender = profile.get("gender") or "male"
    age = max(14, min(90, int(profile.get("age") or 25)))
    h = max(130.0, min(230.0, float(profile.get("height_cm") or 175.0)))
    w = max(35.0, min(220.0, float(profile.get("weight_kg") or 70.0)))
    act = ACTIVITY_FACTORS.get(profile.get("activity") or "light", 1.375)
    goal = profile.get("goal") or "cut"

    bmr = 10.0 * w + 6.25 * h - 5.0 * age + (5.0 if gender == "male" else -161.0)
    tdee = bmr * act

    if goal == "cut":
        cal = max(1300, round((tdee - 350) / 10) * 10)
        protein = round(w * 1.7)
        fat = round((cal * 0.25) / 9.0)
    elif goal == "bulk":
        cal = round((tdee + 250) / 10) * 10
        protein = round(w * 1.8)
        fat = round((cal * 0.25) / 9.0)
    else:
        cal = round(tdee / 10) * 10
        protein = round(w * 1.5)
        fat = round((cal * 0.27) / 9.0)

    carbs = max(60, round((cal - protein * 4 - fat * 9) / 4.0))
    water = max(1500, min(4000, round((w * 33) / 100) * 100))

    if profile.get("custom_targets"):
        cal = max(1000, int(profile.get("calorie_target") or cal))
        protein = max(30, int(profile.get("protein_g") or protein))
        carbs = max(30, int(profile.get("carbs_g") or carbs))
        fat = max(20, int(profile.get("fat_g") or fat))
        water = max(1000, int(profile.get("water_ml") or water))

    return {
        "bmr": int(round(bmr)),
        "tdee": int(round(tdee)),
        "calorie_target": int(cal),
        "protein_g": int(protein),
        "carbs_g": int(carbs),
        "fat_g": int(fat),
        "water_ml": int(water),
        "exercise_min_target": max(10, min(120, int(profile.get("exercise_min_target") or 25))),
        "goal_label": {"cut": "减脂塑形", "maintain": "健康维持", "bulk": "增肌强体"}.get(goal, "减脂塑形"),
    }


def _load_data(base_dir: str) -> dict:
    fp = _data_path(base_dir)
    data = {}
    if os.path.isfile(fp):
        try:
            with open(fp, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            data = {}
    if not isinstance(data, dict):
        data = {}
    prof = _default_profile()
    if isinstance(data.get("profile"), dict):
        prof.update(data["profile"])
    data["profile"] = prof
    for k in ("meals", "workouts", "body_logs", "water_logs", "prs"):
        if not isinstance(data.get(k), dict):
            data[k] = {}
    for k in ("custom_foods", "custom_plans"):
        if not isinstance(data.get(k), list):
            data[k] = []
    if not isinstance(data.get("fasting"), dict):
        data["fasting"] = {"active": False, "start_ts": 0, "plan_hours": 16, "completed_count": 0}
    if not isinstance(data.get("week_schedule"), dict):
        data["week_schedule"] = dict(DEFAULT_WEEK_SCHEDULE)
    return data


def _save_data(base_dir: str, data: dict) -> None:
    fp = _data_path(base_dir)
    tmp = fp + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, fp)
    try:
        os.chmod(fp, 0o600)
    except OSError:
        pass


def _calc_e1rm(weight: float, reps: int) -> float:
    w = max(0.0, float(weight or 0))
    r = max(0, int(reps or 0))
    if w <= 0 or r <= 0:
        return 0.0
    if r == 1:
        return round(w, 1)
    return round(w * (1.0 + min(r, 20) / 30.0), 1)


def _recompute_prs(data: dict) -> dict:
    prs = {}
    for day_list in (data.get("workouts") or {}).values():
        if not isinstance(day_list, list):
            continue
        for wk in day_list:
            for ex in (wk.get("exercises") or []):
                name = str(ex.get("name") or "").strip()
                if not name:
                    continue
                for s in (ex.get("sets") or []):
                    if s.get("done") is False:
                        continue
                    w = float(s.get("weight") or 0)
                    r = int(s.get("reps") or 0)
                    if r <= 0:
                        continue
                    e1rm = _calc_e1rm(w, r)
                    cur = prs.get(name) or {"max_weight": 0.0, "max_reps": 0, "best_e1rm": 0.0}
                    if w > cur["max_weight"]:
                        cur["max_weight"] = round(w, 1)
                    if r > cur["max_reps"]:
                        cur["max_reps"] = r
                    if e1rm > cur["best_e1rm"]:
                        cur["best_e1rm"] = e1rm
                    prs[name] = cur
    data["prs"] = prs
    return prs


def _workout_stats(wk: dict) -> tuple[float, int, int]:
    vol = 0.0
    done_s = 0
    total_s = 0
    for ex in (wk.get("exercises") or []):
        for s in (ex.get("sets") or []):
            total_s += 1
            if s.get("done", True):
                done_s += 1
                w = float(s.get("weight") or 0)
                r = int(s.get("reps") or 0)
                if w > 0 and r > 0:
                    vol += w * r
    return round(vol, 1), done_s, total_s


def _compute_streak(data: dict, ref_date: str) -> int:
    active_days = set()
    for d, arr in (data.get("meals") or {}).items():
        if arr:
            active_days.add(d)
    for d, arr in (data.get("workouts") or {}).items():
        if arr:
            active_days.add(d)
    for d, ml in (data.get("water_logs") or {}).items():
        if int(ml or 0) > 0:
            active_days.add(d)
    try:
        cur = datetime.date.fromisoformat(ref_date)
    except Exception:
        cur = datetime.date.today()
    streak = 0
    if cur.strftime("%Y-%m-%d") not in active_days:
        cur = cur - datetime.timedelta(days=1)
    while cur.strftime("%Y-%m-%d") in active_days:
        streak += 1
        cur = cur - datetime.timedelta(days=1)
    return streak


def _infer_food_light(kcal: float, protein: float, carbs: float, fat: float) -> str:
    if kcal <= 120:
        return "green"
    pro_ratio = (protein * 4.0) / max(1.0, kcal)
    fat_ratio = (fat * 9.0) / max(1.0, kcal)
    if pro_ratio >= 0.25 and fat_ratio <= 0.35:
        return "green"
    if fat_ratio >= 0.45 or kcal >= 700:
        return "red"
    return "yellow"


def _compute_muscle_heat(data: dict, ref_dt: datetime.date) -> dict:
    """7-day completed sets count per muscle group for SVG body heatmap."""
    heat = {"胸部": 0, "背部": 0, "下肢": 0, "臀腿": 0, "肩部": 0, "手臂": 0, "核心": 0, "有氧": 0}
    for i in range(7):
        day_k = (ref_dt - datetime.timedelta(days=i)).strftime("%Y-%m-%d")
        for wk in (data.get("workouts", {}).get(day_k) or []):
            for ex in (wk.get("exercises") or []):
                grp = str(ex.get("group") or EXERCISE_GUIDES.get(ex.get("name", ""), {}).get("group") or "")
                done_cnt = sum(1 for s in (ex.get("sets") or []) if s.get("done", True))
                if grp in heat:
                    heat[grp] += done_cnt
                elif grp == "全身":
                    for k in ("胸部", "背部", "下肢", "核心"):
                        heat[k] += max(1, done_cnt // 2)
            for c in (wk.get("cardio") or []):
                heat["有氧"] += max(1, int((c.get("minutes") or 10) // 10))
    return heat


def _compute_last_exercise_map(data: dict, before_date: str) -> dict:
    """Last recorded set per exercise strictly before `before_date` (for Hevy-style Previous hint)."""
    res = {}
    for d in sorted((data.get("workouts") or {}).keys(), reverse=True):
        if d >= before_date:
            continue
        for wk in (data["workouts"].get(d) or []):
            for ex in (wk.get("exercises") or []):
                nm = str(ex.get("name") or "").strip()
                if not nm or nm in res:
                    continue
                done_sets = [s for s in (ex.get("sets") or []) if s.get("done", True)]
                if done_sets:
                    best = max(done_sets, key=lambda x: (float(x.get("weight") or 0), int(x.get("reps") or 0)))
                    res[nm] = {"weight": best.get("weight") or 0, "reps": best.get("reps") or 0, "date": d}
    return res


def _compute_achievements(data: dict, targets: dict, streak: int) -> list:
    total_wks = sum(len(v) for v in (data.get("workouts") or {}).values() if isinstance(v, list))
    total_meals_days = sum(1 for v in (data.get("meals") or {}).values() if v)
    pr_cnt = len(data.get("prs") or {})
    fast_cnt = int((data.get("fasting") or {}).get("completed_count") or 0)
    water_hit = any(int(v or 0) >= targets["water_ml"] for v in (data.get("water_logs") or {}).values())
    pro_hit = False
    for arr in (data.get("meals") or {}).values():
        if sum(float(x.get("protein") or 0) for x in (arr or [])) >= targets["protein_g"] * 0.9:
            pro_hit = True
            break
    return [
        {"id": "first_step", "name": "迈出第一步", "desc": "完成首次饮食或训练记录", "unlocked": (total_wks + total_meals_days) > 0},
        {"id": "first_wk", "name": "居家开练", "desc": "完成第 1 次居家健身打卡", "unlocked": total_wks >= 1},
        {"id": "streak_3", "name": "三日成惯", "desc": "连续打卡达到 3 天", "unlocked": streak >= 3},
        {"id": "streak_7", "name": "自律一周", "desc": "连续打卡达到 7 天", "unlocked": streak >= 7},
        {"id": "wk_10", "name": "十次蜕变", "desc": "累计完成 10 次训练", "unlocked": total_wks >= 10},
        {"id": "pro_star", "name": "蛋白达人", "desc": "单日蛋白质达标（≥90%）", "unlocked": pro_hit},
        {"id": "water_star", "name": "水润满格", "desc": "单日饮水量达到目标", "unlocked": water_hit},
        {"id": "pr_star", "name": "突破极限", "desc": "点亮至少 3 个动作 PR 记录", "unlocked": pr_cnt >= 3 or fast_cnt >= 1},
    ]


def _plain_coach_tip(targets: dict, kcal_in: float, protein_in: float, workouts_today: list, water_ml: int) -> str:
    cal_left = int(round(targets["calorie_target"] - kcal_in))
    prot_left = int(round(targets["protein_g"] - protein_in))
    if kcal_in <= 0 and not workouts_today:
        return "新的一天！先喝杯温水，吃顿含鸡蛋/牛奶的早餐，或直接点「开始今日跟练」激活 20 分钟吧。"
    parts = []
    if prot_left > 18:
        approx = "1 掌心鸡胸肉" if prot_left >= 28 else "2 个水煮蛋 + 1 盒牛奶"
        parts.append(f"还差约 {prot_left}g 蛋白质（≈ {approx}）")
    elif protein_in >= targets["protein_g"]:
        parts.append("今日蛋白质已达标，表现超棒")
    if cal_left > 150:
        parts.append(f"剩余热量额度 {cal_left} kcal")
    elif cal_left < -200:
        parts.append(f"今日略超 {abs(cal_left)} kcal，别焦虑，今晚多喝水、明天正常吃即可")
    else:
        parts.append("热量控制很精准")
    if water_ml < targets["water_ml"] * 0.6:
        parts.append("记得顺手补水")
    if not workouts_today:
        parts.append("有空可跟练今日居家课表")
    return " · ".join(parts)


def get_dashboard(base_dir: str, date_str: str = "") -> dict:
    d = norm_date(date_str)
    with _FIT_LOCK:
        data = _load_data(base_dir)
        prof = dict(data["profile"])
        targets = compute_targets(prof)

        meals = list(data["meals"].get(d) or [])
        workouts = list(data["workouts"].get(d) or [])
        water_ml = int(data["water_logs"].get(d) or 0)
        body_today = data["body_logs"].get(d) or None

        kcal_in = round(sum(float(m.get("kcal") or 0) for m in meals), 1)
        protein_in = round(sum(float(m.get("protein") or 0) for m in meals), 1)
        carbs_in = round(sum(float(m.get("carbs") or 0) for m in meals), 1)
        fat_in = round(sum(float(m.get("fat") or 0) for m in meals), 1)

        kcal_out = round(sum(float(w.get("est_kcal") or 0) for w in workouts), 1)
        exercise_min = int(sum(int(w.get("duration_min") or 0) for w in workouts))
        total_vol = 0.0
        done_sets = 0
        total_sets = 0
        for w in workouts:
            v, ds, ts = _workout_stats(w)
            total_vol += v
            done_sets += ds
            total_sets += ts

        try:
            ref_dt = datetime.date.fromisoformat(d)
        except Exception:
            ref_dt = datetime.date.today()

        yest = (ref_dt - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
        y_meals = data["meals"].get(yest) or []
        yest_types = sorted(set(str(m.get("meal_type") or "lunch") for m in y_meals))

        # 30-day trend + 35-day check-in heatmap calendar
        trend = []
        recent_weights = []
        for i in range(29, -1, -1):
            day_k = (ref_dt - datetime.timedelta(days=i)).strftime("%Y-%m-%d")
            b_log = data["body_logs"].get(day_k) or {}
            wt = float(b_log["weight_kg"]) if b_log.get("weight_kg") else None
            if wt is not None:
                recent_weights.append(wt)
            ma7 = round(sum(recent_weights[-7:]) / len(recent_weights[-7:]), 2) if (wt is not None and recent_weights) else None
            d_meals = data["meals"].get(day_k) or []
            d_wks = data["workouts"].get(day_k) or []
            trend.append({
                "date": day_k,
                "label": day_k[5:],
                "weight_kg": wt,
                "ma7": ma7,
                "body_fat": float(b_log["body_fat"]) if b_log.get("body_fat") else None,
                "kcal_in": int(round(sum(float(x.get("kcal") or 0) for x in d_meals))),
                "kcal_out": int(round(sum(float(x.get("est_kcal") or 0) for x in d_wks))),
                "protein": int(round(sum(float(x.get("protein") or 0) for x in d_meals))),
                "trained": len(d_wks) > 0,
            })

        calendar = []
        for i in range(34, -1, -1):
            day_k = (ref_dt - datetime.timedelta(days=i)).strftime("%Y-%m-%d")
            has_m = bool(data["meals"].get(day_k))
            has_w = bool(data["workouts"].get(day_k))
            has_wa = int(data["water_logs"].get(day_k) or 0) >= targets["water_ml"] * 0.7
            lvl = (1 if has_m else 0) + (1 if has_w else 0) + (1 if has_wa else 0)
            calendar.append({"date": day_k, "day": day_k[8:], "level": lvl, "trained": has_w, "has_meal": has_m})

        all_b_dates = sorted([k for k, v in data["body_logs"].items() if isinstance(v, dict) and v.get("weight_kg")])
        latest_body = dict(data["body_logs"][all_b_dates[-1]], date=all_b_dates[-1]) if all_b_dates else None

        streak = _compute_streak(data, d)
        tip = _plain_coach_tip(targets, kcal_in, protein_in, workouts, water_ml)
        muscle_heat = _compute_muscle_heat(data, ref_dt)
        last_ex_map = _compute_last_exercise_map(data, d)
        achievements = _compute_achievements(data, targets, streak)

        # Weekly schedule & today's recommended plan
        week_sched = data.get("week_schedule") or dict(DEFAULT_WEEK_SCHEDULE)
        today_wd = str(ref_dt.weekday())
        today_plan_id = str(week_sched.get(today_wd) or "")
        # Count workouts this week (Mon..Sun containing ref_dt)
        mon_dt = ref_dt - datetime.timedelta(days=ref_dt.weekday())
        week_trained_days = sum(
            1 for i in range(7)
            if bool(data["workouts"].get((mon_dt + datetime.timedelta(days=i)).strftime("%Y-%m-%d")))
        )

        # Meal distribution by slot
        meal_dist = {}
        for k in MEAL_TYPES:
            meal_dist[k] = int(round(sum(float(m.get("kcal") or 0) for m in meals if (m.get("meal_type") or "lunch") == k)))

        return {
            "date": d,
            "weekday": ref_dt.weekday(),
            "profile": prof,
            "targets": targets,
            "summary": {
                "kcal_in": int(round(kcal_in)),
                "kcal_out": int(round(kcal_out)),
                "kcal_net": int(round(kcal_in - kcal_out)),
                "kcal_left": int(round(targets["calorie_target"] - kcal_in)),
                "protein": protein_in,
                "carbs": carbs_in,
                "fat": fat_in,
                "water_ml": water_ml,
                "water_target": targets["water_ml"],
                "exercise_min": exercise_min,
                "exercise_target_min": targets["exercise_min_target"],
                "workout_count": len(workouts),
                "week_trained_days": week_trained_days,
                "total_volume": round(total_vol, 1),
                "done_sets": done_sets,
                "total_sets": total_sets,
                "streak_days": streak,
                "coach_tip": tip,
                "meal_dist": meal_dist,
            },
            "meals": meals,
            "yesterday_meal_types": yest_types,
            "meal_combos": MEAL_COMBOS,
            "workouts": workouts,
            "body_today": body_today,
            "latest_body": latest_body,
            "trend": trend,
            "calendar": calendar,
            "muscle_heat": muscle_heat,
            "last_exercise_map": last_ex_map,
            "achievements": achievements,
            "fasting": data.get("fasting") or {"active": False, "start_ts": 0, "plan_hours": 16, "completed_count": 0},
            "week_schedule": week_sched,
            "today_plan_id": today_plan_id,
            "prs": data.get("prs") or {},
            "food_library": list(data.get("custom_foods") or []) + BUILTIN_FOOD_LIBRARY,
            "plans": list(data.get("custom_plans") or []) + BUILTIN_WORKOUT_PLANS,
            "exercise_guides": EXERCISE_GUIDES,
            "cardio_mets": CARDIO_METS,
        }


def update_profile(base_dir: str, updates: dict) -> dict:
    with _FIT_LOCK:
        data = _load_data(base_dir)
        prof = data["profile"]
        for k in ("gender", "activity", "goal", "environment"):
            if k in updates and str(updates[k]).strip():
                prof[k] = str(updates[k]).strip()
        for k in ("age", "weekly_days", "calorie_target", "protein_g", "carbs_g", "fat_g", "water_ml", "exercise_min_target"):
            if k in updates and updates[k] not in (None, ""):
                try:
                    prof[k] = int(round(float(updates[k])))
                except Exception:
                    pass
        for k in ("height_cm", "weight_kg"):
            if k in updates and updates[k] not in (None, ""):
                try:
                    prof[k] = round(float(updates[k]), 1)
                except Exception:
                    pass
        if "custom_targets" in updates:
            prof["custom_targets"] = bool(updates["custom_targets"])
        prof["onboarded"] = True
        if updates.get("weight_kg") and not data["body_logs"].get(today_str()):
            data["body_logs"][today_str()] = {
                "weight_kg": prof["weight_kg"],
                "body_fat": None,
                "waist_cm": None,
                "note": "初始身体建档",
                "ts": int(time.time()),
            }
        data["profile"] = prof
        _save_data(base_dir, data)
    return get_dashboard(base_dir, norm_date(updates.get("date") or ""))


def update_fasting(base_dir: str, action: str = "start", plan_hours: int = 16, date_str: str = "") -> dict:
    now = int(time.time())
    with _FIT_LOCK:
        data = _load_data(base_dir)
        f = dict(data.get("fasting") or {"active": False, "start_ts": 0, "plan_hours": 16, "completed_count": 0})
        if plan_hours in (12, 14, 16, 18):
            f["plan_hours"] = int(plan_hours)
        if action == "start":
            f["active"] = True
            f["start_ts"] = now
        elif action == "stop":
            if f.get("active") and f.get("start_ts"):
                elapsed_h = (now - int(f["start_ts"])) / 3600.0
                if elapsed_h >= max(8.0, float(f.get("plan_hours") or 16) * 0.85):
                    f["completed_count"] = int(f.get("completed_count") or 0) + 1
            f["active"] = False
            f["start_ts"] = 0
        data["fasting"] = f
        _save_data(base_dir, data)
    return {"ok": True, "fasting": f, "dashboard": get_dashboard(base_dir, date_str)}


def update_week_schedule(base_dir: str, schedule: dict, date_str: str = "") -> dict:
    with _FIT_LOCK:
        data = _load_data(base_dir)
        cur = dict(data.get("week_schedule") or DEFAULT_WEEK_SCHEDULE)
        for k in ("0", "1", "2", "3", "4", "5", "6"):
            if k in schedule:
                cur[k] = str(schedule[k] or "").strip()[:60]
        data["week_schedule"] = cur
        _save_data(base_dir, data)
    return {"ok": True, "week_schedule": cur, "dashboard": get_dashboard(base_dir, date_str)}


def add_meals(base_dir: str, date_str: str, items: list, source: str = "manual") -> dict:
    d = norm_date(date_str)
    now = int(time.time())
    ms = int(time.time() * 1000)
    added = []
    with _FIT_LOCK:
        data = _load_data(base_dir)
        day_list = list(data["meals"].get(d) or [])
        for idx, it in enumerate(items or []):
            if not isinstance(it, dict):
                continue
            name = str(it.get("name") or "").strip()[:60]
            if not name:
                continue
            mtype = str(it.get("meal_type") or "lunch").strip().lower()
            if mtype not in MEAL_TYPES:
                mtype = "lunch"
            kcal = max(0, round(float(it.get("kcal") or 0), 1))
            pro = max(0, round(float(it.get("protein") or 0), 1))
            carb = max(0, round(float(it.get("carbs") or 0), 1))
            fat = max(0, round(float(it.get("fat") or 0), 1))
            light = str(it.get("light") or "")
            if light not in ("green", "yellow", "red"):
                light = _infer_food_light(kcal, pro, carb, fat)
            rec = {
                "id": f"m_{ms}_{idx}",
                "meal_type": mtype,
                "name": name,
                "portion": str(it.get("portion") or it.get("unit") or "1份").strip()[:30],
                "kcal": kcal,
                "protein": pro,
                "carbs": carb,
                "fat": fat,
                "light": light,
                "note": str(it.get("note") or "").strip()[:120],
                "source": source,
                "ts": now,
            }
            day_list.append(rec)
            added.append(rec)
        data["meals"][d] = day_list
        _save_data(base_dir, data)
    return {"ok": True, "added": added, "dashboard": get_dashboard(base_dir, d)}


def update_meal(base_dir: str, date_str: str, meal_id: str, updates: dict) -> dict:
    d = norm_date(date_str)
    with _FIT_LOCK:
        data = _load_data(base_dir)
        day_list = list(data["meals"].get(d) or [])
        for m in day_list:
            if m.get("id") == meal_id:
                if str(updates.get("name") or "").strip():
                    m["name"] = str(updates["name"]).strip()[:60]
                if str(updates.get("meal_type") or "").strip() in MEAL_TYPES:
                    m["meal_type"] = str(updates["meal_type"]).strip()
                if "portion" in updates:
                    m["portion"] = str(updates.get("portion") or "1份").strip()[:30]
                for nk in ("kcal", "protein", "carbs", "fat"):
                    if nk in updates and updates[nk] not in (None, ""):
                        m[nk] = max(0, round(float(updates[nk]), 1))
                m["light"] = _infer_food_light(m["kcal"], m["protein"], m["carbs"], m["fat"])
                break
        data["meals"][d] = day_list
        _save_data(base_dir, data)
    return {"ok": True, "dashboard": get_dashboard(base_dir, d)}


def delete_meal(base_dir: str, date_str: str, meal_id: str) -> dict:
    d = norm_date(date_str)
    with _FIT_LOCK:
        data = _load_data(base_dir)
        data["meals"][d] = [x for x in (data["meals"].get(d) or []) if x.get("id") != meal_id]
        _save_data(base_dir, data)
    return {"ok": True, "dashboard": get_dashboard(base_dir, d)}


def copy_yesterday_meal(base_dir: str, date_str: str, meal_type: str = "") -> dict:
    d = norm_date(date_str)
    yest = (datetime.date.fromisoformat(d) - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
    with _FIT_LOCK:
        data = _load_data(base_dir)
        y_list = list(data["meals"].get(yest) or [])
        if meal_type and meal_type in MEAL_TYPES:
            y_list = [x for x in y_list if x.get("meal_type") == meal_type]
    if not y_list:
        raise ValueError("昨天没有可复制的对应餐食记录")
    return add_meals(base_dir, d, y_list, source="copy")


def save_custom_food(base_dir: str, item: dict) -> dict:
    name = str(item.get("name") or "").strip()[:50]
    if not name:
        raise ValueError("食物名称不能为空")
    kcal = max(0, round(float(item.get("kcal") or 0), 1))
    pro = max(0, round(float(item.get("protein") or 0), 1))
    carb = max(0, round(float(item.get("carbs") or 0), 1))
    fat = max(0, round(float(item.get("fat") or 0), 1))
    food = {
        "id": str(item.get("id") or f"cf_{int(time.time() * 1000)}"),
        "name": name,
        "unit": str(item.get("unit") or item.get("portion") or "1份").strip()[:24],
        "cat": str(item.get("cat") or "自定义").strip()[:16],
        "light": _infer_food_light(kcal, pro, carb, fat),
        "kcal": kcal,
        "protein": pro,
        "carbs": carb,
        "fat": fat,
        "custom": True,
    }
    with _FIT_LOCK:
        data = _load_data(base_dir)
        lst = [x for x in data["custom_foods"] if x.get("id") != food["id"] and x.get("name") != food["name"]]
        lst.insert(0, food)
        data["custom_foods"] = lst[:60]
        _save_data(base_dir, data)
    return {"ok": True, "food": food, "food_library": data["custom_foods"] + BUILTIN_FOOD_LIBRARY}


def delete_custom_food(base_dir: str, food_id: str) -> dict:
    with _FIT_LOCK:
        data = _load_data(base_dir)
        data["custom_foods"] = [x for x in data["custom_foods"] if x.get("id") != food_id]
        _save_data(base_dir, data)
    return {"ok": True, "food_library": data["custom_foods"] + BUILTIN_FOOD_LIBRARY}


def save_workout(base_dir: str, date_str: str, workout: dict, source: str = "manual") -> dict:
    d = norm_date(date_str)
    now = int(time.time())
    wid = str(workout.get("id") or f"wk_{int(time.time() * 1000)}")
    title = str(workout.get("title") or workout.get("name") or "居家训练").strip()[:60]
    kind = str(workout.get("kind") or "strength").strip()
    duration_min = max(0, int(round(float(workout.get("duration_min") or 0))))
    exercises = []
    for ex in (workout.get("exercises") or []):
        if not isinstance(ex, dict) or not str(ex.get("name") or "").strip():
            continue
        ename = str(ex.get("name")).strip()[:40]
        guide = EXERCISE_GUIDES.get(ename) or {}
        sets_norm = []
        for s in (ex.get("sets") or []):
            if not isinstance(s, dict):
                continue
            sets_norm.append({
                "weight": max(0.0, round(float(s.get("weight") or 0), 1)),
                "reps": max(0, int(round(float(s.get("reps") or 0)))),
                "done": bool(s.get("done", True)),
            })
        if not sets_norm:
            sets_norm = [{"weight": 0.0, "reps": 12, "done": False}]
        exercises.append({
            "name": ename,
            "group": str(ex.get("group") or guide.get("group") or "全身"),
            "rest_sec": max(10, min(300, int(ex.get("rest_sec") or 60))),
            "timed": bool(ex["timed"]) if "timed" in ex else bool(guide.get("timed", False)),
            "cue": str(ex.get("cue") or guide.get("cue") or "").strip()[:180],
            "breath": str(ex.get("breath") or guide.get("breath") or "").strip()[:80],
            "sets": sets_norm,
        })
    cardio = []
    for c in (workout.get("cardio") or []):
        if not isinstance(c, dict) or not str(c.get("name") or "").strip():
            continue
        c_min = max(1, int(round(float(c.get("minutes") or 15))))
        c_name = str(c.get("name")).strip()[:40]
        cardio.append({
            "name": c_name,
            "minutes": c_min,
            "distance_km": round(float(c.get("distance_km") or 0), 2) if c.get("distance_km") else 0,
            "kcal": max(0, int(round(float(c.get("kcal") or 0)))),
        })

    with _FIT_LOCK:
        data = _load_data(base_dir)
        weight_kg = float(data["profile"].get("weight_kg") or 70.0)
        est_kcal = int(round(float(workout.get("est_kcal") or 0)))
        if est_kcal <= 0:
            c_kcal = 0
            for c in cardio:
                if c["kcal"] > 0:
                    c_kcal += c["kcal"]
                else:
                    met = CARDIO_METS.get(c["name"], 6.5)
                    k = int(round(met * weight_kg * (c["minutes"] / 60.0)))
                    c["kcal"] = k
                    c_kcal += k
            done_sets_cnt = sum(1 for ex in exercises for s in ex["sets"] if s.get("done", True))
            str_kcal = done_sets_cnt * 7 if exercises else (int(round(duration_min * 5.2)) if duration_min else 0)
            est_kcal = c_kcal + str_kcal
        if duration_min <= 0:
            duration_min = sum(c["minutes"] for c in cardio) + max(5, sum(len(ex["sets"]) for ex in exercises) * 2)

        old_prs = dict(data.get("prs") or {})
        rec = {
            "id": wid,
            "title": title,
            "kind": kind,
            "duration_min": duration_min,
            "est_kcal": est_kcal,
            "exercises": exercises,
            "cardio": cardio,
            "note": str(workout.get("note") or "").strip()[:240],
            "source": source,
            "ts": now,
        }
        day_list = list(data["workouts"].get(d) or [])
        replaced = False
        for i, x in enumerate(day_list):
            if x.get("id") == wid:
                day_list[i] = rec
                replaced = True
                break
        if not replaced:
            day_list.insert(0, rec)
        data["workouts"][d] = day_list
        new_prs = _recompute_prs(data)
        broken = []
        for ex in exercises:
            nm = ex["name"]
            if nm in new_prs:
                prev = old_prs.get(nm) or {"best_e1rm": 0.0, "max_reps": 0}
                if (new_prs[nm]["best_e1rm"] > prev.get("best_e1rm", 0) and new_prs[nm]["best_e1rm"] > 0) or (
                    new_prs[nm]["best_e1rm"] == 0 and new_prs[nm]["max_reps"] > prev.get("max_reps", 0) and prev.get("max_reps", 0) > 0
                ):
                    broken.append(nm)
        _save_data(base_dir, data)
    return {"ok": True, "workout": rec, "new_prs": broken, "dashboard": get_dashboard(base_dir, d)}


def delete_workout(base_dir: str, date_str: str, workout_id: str) -> dict:
    d = norm_date(date_str)
    with _FIT_LOCK:
        data = _load_data(base_dir)
        data["workouts"][d] = [x for x in (data["workouts"].get(d) or []) if x.get("id") != workout_id]
        _recompute_prs(data)
        _save_data(base_dir, data)
    return {"ok": True, "dashboard": get_dashboard(base_dir, d)}


def save_workout_template(base_dir: str, tpl: dict) -> dict:
    name = str(tpl.get("name") or tpl.get("title") or "").strip()[:50]
    if not name:
        raise ValueError("模板名称不能为空")
    exercises = []
    for ex in (tpl.get("exercises") or []):
        if not isinstance(ex, dict) or not str(ex.get("name") or "").strip():
            continue
        ename = str(ex.get("name")).strip()[:40]
        guide = EXERCISE_GUIDES.get(ename) or {}
        exercises.append({
            "name": ename,
            "group": str(ex.get("group") or guide.get("group") or "全身"),
            "rest_sec": int(ex.get("rest_sec") or 60),
            "timed": bool(ex["timed"]) if "timed" in ex else bool(guide.get("timed", False)),
            "cue": str(ex.get("cue") or guide.get("cue") or "").strip()[:180],
            "breath": str(ex.get("breath") or guide.get("breath") or "").strip()[:80],
            "sets": [{"weight": float(s.get("weight") or 0), "reps": int(s.get("reps") or 12), "done": False} for s in (ex.get("sets") or [])] or [{"weight": 0, "reps": 12, "done": False}],
        })
    plan = {
        "id": str(tpl.get("id") or f"tpl_{int(time.time() * 1000)}"),
        "name": name,
        "level": str(tpl.get("level") or "自定义课表")[:16],
        "desc": str(tpl.get("desc") or f"共 {len(exercises)} 个动作").strip()[:140],
        "duration_min": int(tpl.get("duration_min") or 25),
        "est_kcal": int(tpl.get("est_kcal") or 180),
        "exercises": exercises,
        "custom": True,
    }
    with _FIT_LOCK:
        data = _load_data(base_dir)
        lst = [x for x in data["custom_plans"] if x.get("id") != plan["id"]]
        lst.insert(0, plan)
        data["custom_plans"] = lst[:20]
        _save_data(base_dir, data)
    return {"ok": True, "plan": plan, "plans": data["custom_plans"] + BUILTIN_WORKOUT_PLANS}


def delete_workout_template(base_dir: str, plan_id: str) -> dict:
    with _FIT_LOCK:
        data = _load_data(base_dir)
        data["custom_plans"] = [x for x in data["custom_plans"] if x.get("id") != plan_id]
        _save_data(base_dir, data)
    return {"ok": True, "plans": data["custom_plans"] + BUILTIN_WORKOUT_PLANS}


def log_body_metric(base_dir: str, date_str: str, payload: dict) -> dict:
    d = norm_date(date_str)
    with _FIT_LOCK:
        data = _load_data(base_dir)
        cur = dict(data["body_logs"].get(d) or {})
        if payload.get("weight_kg") not in (None, ""):
            wt = round(float(payload["weight_kg"]), 1)
            cur["weight_kg"] = wt
            if d == today_str():
                data["profile"]["weight_kg"] = wt
        if payload.get("body_fat") not in (None, ""):
            cur["body_fat"] = round(float(payload["body_fat"]), 1)
        if payload.get("waist_cm") not in (None, ""):
            cur["waist_cm"] = round(float(payload["waist_cm"]), 1)
        if "note" in payload:
            cur["note"] = str(payload.get("note") or "").strip()[:120]
        cur["ts"] = int(time.time())
        data["body_logs"][d] = cur
        _save_data(base_dir, data)
    return {"ok": True, "body": cur, "dashboard": get_dashboard(base_dir, d)}


def update_water(base_dir: str, date_str: str, delta_ml: int = 0, set_ml=None) -> dict:
    d = norm_date(date_str)
    with _FIT_LOCK:
        data = _load_data(base_dir)
        cur = int(data["water_logs"].get(d) or 0)
        if set_ml is not None:
            nxt = max(0, min(8000, int(set_ml)))
        else:
            nxt = max(0, min(8000, cur + int(delta_ml or 0)))
        data["water_logs"][d] = nxt
        _save_data(base_dir, data)
    return {"ok": True, "water_ml": nxt, "dashboard": get_dashboard(base_dir, d)}


def export_csv(base_dir: str) -> str:
    with _FIT_LOCK:
        data = _load_data(base_dir)
    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.writer(buf)
    w.writerow(["类型", "日期", "分类/标题", "内容明细", "热量(kcal)", "蛋白(g)", "碳水(g)", "脂肪(g)", "备注"])
    all_dates = sorted(set(list(data["meals"].keys()) + list(data["workouts"].keys()) + list(data["body_logs"].keys())), reverse=True)
    for d in all_dates:
        for m in (data["meals"].get(d) or []):
            w.writerow(["饮食", d, MEAL_TYPES.get(m.get("meal_type"), m.get("meal_type")), f"{m.get('name')} ({m.get('portion', '')})", m.get("kcal", 0), m.get("protein", 0), m.get("carbs", 0), m.get("fat", 0), m.get("note", "")])
        for wk in (data["workouts"].get(d) or []):
            ex_s = "; ".join(f"{e['name']} {len(e.get('sets', []))}组" for e in (wk.get("exercises") or []))
            cd_s = "; ".join(f"{c['name']} {c.get('minutes', 0)}分" for c in (wk.get("cardio") or []))
            w.writerow(["训练", d, wk.get("title", ""), " | ".join(x for x in (ex_s, cd_s) if x), wk.get("est_kcal", 0), "", "", "", wk.get("note", "")])
        b = data["body_logs"].get(d)
        if isinstance(b, dict) and (b.get("weight_kg") or b.get("body_fat")):
            w.writerow(["身体", d, "体测", f"体重:{b.get('weight_kg', '')}kg 体脂:{b.get('body_fat', '')}% 腰围:{b.get('waist_cm', '')}cm", "", "", "", "", b.get("note", "")])
    return buf.getvalue()


# ================= AI Coach Integration =================

def _extract_json_block(text: str) -> dict:
    s = str(text or "").strip()
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", s)
    if m:
        s = m.group(1).strip()
    start = s.find("{")
    end = s.rfind("}")
    if start >= 0 and end > start:
        s = s[start:end + 1]
    return json.loads(s)


def ai_meal_items(items, *, meal_type=None, fallback="lunch") -> list:
    types = {**{label: key for key, label in MEAL_TYPES.items()}, **{key: key for key in MEAL_TYPES}}
    def resolve(value):
        return types.get(str(value or "").strip().lower())

    default = resolve(meal_type) or fallback
    result = [dict(item, meal_type=resolve(item.get("meal_type")) or default)
              for item in (items or []) if isinstance(item, dict) and str(item.get("name") or "").strip()]
    if not result:
        raise ValueError("未识别到可记录的食物")
    return result


def ai_parse_entry(agent, base_dir: str, text: str = "", image_data_url: str = "", hint: str = "auto", date_str: str = "", auto_save: bool = False) -> dict:
    d = norm_date(date_str)
    cfg = agent.load_config()
    model = cfg.get("model") or "gpt-4o-mini"

    now_h = datetime.datetime.now().hour
    guess_meal = "breakfast" if now_h < 10 else ("lunch" if now_h < 15 else ("dinner" if now_h < 21 else "snack"))

    sys_prompt = (
        "你是 NovaNAS 专业且温和的健身与营养私教，服务对象是居家健身小白。\n"
        "请把用户输入（文字或餐食照片）精准解析为严格 JSON，不要输出除 JSON 以外的任何文字。\n"
        "判断这是饮食记录(kind='meal')还是训练记录(kind='workout')；若上传了食物照片则必为 kind='meal'。\n"
        "1) 当 kind='meal' 时返回：\n"
        '{"kind":"meal","items":[{"meal_type":"breakfast|lunch|dinner|snack","name":"菜品名","portion":"直观份量如1碗/150g/1个","kcal":250,"protein":18,"carbs":28,"fat":7,"light":"green|yellow|red"}],"coach_note":"1句温柔实用的小白营养建议"}\n'
        "每项食物都要标注所属餐次。按用户描述的餐次或用餐时间归类；同一种食物在两餐出现时分成两项。"
        "例如「早上鸡蛋和牛奶，中午米饭，晚上也吃了鸡蛋」应返回四项，餐次依次为 breakfast、breakfast、lunch、dinner。"
        "只记录实际吃过的食物，下午茶和夜宵归入 snack。\n"
        "2) 当 kind='workout' 时返回：\n"
        '{"kind":"workout","title":"如居家全身力量","duration_min":25,"est_kcal":180,"exercises":[{"name":"动作名","group":"胸部|背部|下肢|臀腿|肩部|手臂|核心|有氧|全身","rest_sec":60,"sets":[{"weight":0,"reps":15,"done":true}]}],"cardio":[{"name":"运动名","minutes":20,"kcal":160}],"coach_note":"1句鼓励+动作安全提醒"}\n'
        f"只有食物所属时段无法从描述中判断时才默认用 {guess_meal}。按中国常见份量估算营养。"
    )

    hint_txt = ""
    if hint == "meal":
        hint_txt = "【提示：用户明确在记录饮食】\n"
    elif hint == "workout":
        hint_txt = "【提示：用户明确在记录健身训练】\n"

    if image_data_url and str(image_data_url).startswith("data:image/"):
        user_content = [
            {"type": "text", "text": f"{hint_txt}{text.strip() or '请识别这张照片里的所有食物/餐品，估算每样菜品的直观份量、热量(kcal)与蛋白质/碳水/脂肪(g)及红绿灯评级。'}"},
            {"type": "image_url", "image_url": {"url": image_data_url}},
        ]
    else:
        if not (text or "").strip():
            raise ValueError("请输入饮食或训练描述，或上传一张餐食照片")
        user_content = f"{hint_txt}{text.strip()}"

    try:
        res = agent.http_request("POST", "/chat/completions", {
            "model": model,
            "messages": [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_content},
            ],
            "temperature": 0.2,
        }, cfg=cfg, timeout=65)
    except Exception as e:
        err = str(e)
        if image_data_url and ("image" in err.lower() or "vision" in err.lower() or "400" in err):
            raise RuntimeError(f"当前模型「{model}」可能不支持图片视觉输入，请在 AI 设置中切换支持视觉的多模态模型后再试。（{err[:140]}）")
        raise

    raw = str(((res.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    parsed = _extract_json_block(raw)
    kind = parsed.get("kind") or ("meal" if image_data_url or hint == "meal" else "workout")
    parsed["kind"] = kind
    if kind == "meal":
        parsed["items"] = ai_meal_items(parsed.get("items"), meal_type=parsed.get("meal_type"), fallback=guess_meal)

    saved_dash = None
    if auto_save:
        if kind == "meal":
            r = add_meals(base_dir, d, parsed["items"], source="ai_photo" if image_data_url else "ai_text")
            saved_dash = r["dashboard"]
        else:
            r = save_workout(base_dir, d, parsed, source="ai_text")
            saved_dash = r["dashboard"]

    return {"ok": True, "parsed": parsed, "saved": bool(auto_save), "dashboard": saved_dash}


def ai_generate_home_plan(agent, base_dir: str, equipment: str = "徒手+瑜伽垫", minutes: int = 25, focus: str = "全身减脂塑形", note: str = "") -> dict:
    """AI generates a ready-to-play custom home workout plan with warm-up, main sets, stretch & cues."""
    dash = get_dashboard(base_dir, today_str())
    cfg = agent.load_config()
    model = cfg.get("model") or "gpt-4o-mini"

    sys_prompt = (
        "你是专业居家私教，请为健身小白生成 1 套可直接跟练的居家训练课表，只返回严格 JSON，不要额外解释。\n"
        "JSON 格式：\n"
        '{"name":"课表名称(18字以内)","level":"AI 定制","desc":"1句话亮点说明","duration_min":25,"est_kcal":190,'
        '"exercises":[{"name":"动作名","group":"热身|胸部|背部|下肢|臀腿|肩部|手臂|核心|有氧|拉伸","rest_sec":45,"timed":false,'
        '"cue":"1句清晰小白动作要领与避坑","breath":"呼吸口诀","sets":[{"weight":0,"reps":12,"done":false}]}]}\n'
        "要求：\n"
        "- 共 5~7 个动作，第 1 个为热身（timed:true, reps 表示秒数如 40），最后 1 个为拉伸（timed:true）；\n"
        "- 中间 3~5 个主训动作安全护关节、居家不扰民，徒手 weight 填 0，哑铃填适合小白的 4~10kg；\n"
        "- 计时类动作（如平板支撑/开合跳/热身/拉伸）必须设 timed:true 且 reps 为秒数。"
    )
    user_msg = (
        f"用户画像：目标 {dash['targets']['goal_label']}，体重 {dash['profile'].get('weight_kg', 70)}kg，居家新手。\n"
        f"可用器材：{equipment}\n单次时长：约 {minutes} 分钟\n训练侧重：{focus}\n特殊需求/避坑：{note or '无（新手保护膝盖和腰部，尽量不扰楼下）'}"
    )
    res = agent.http_request("POST", "/chat/completions", {
        "model": model,
        "messages": [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_msg},
        ],
        "temperature": 0.4,
    }, cfg=cfg, timeout=65)
    raw = str(((res.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    plan_data = _extract_json_block(raw)
    saved = save_workout_template(base_dir, plan_data)
    return {"ok": True, "plan": saved["plan"], "dashboard": get_dashboard(base_dir, today_str())}


def ai_suggest_next_meal(agent, base_dir: str, date_str: str = "") -> dict:
    dash = get_dashboard(base_dir, date_str)
    s = dash["summary"]
    t = dash["targets"]
    eaten = ", ".join(f"{m['name']}({m['kcal']}kcal)" for m in dash["meals"]) or "今天尚未记录饮食"
    cfg = agent.load_config()
    model = cfg.get("model") or "gpt-4o-mini"

    prompt = (
        f"用户是居家健身小白，当前目标：{t['goal_label']}。\n"
        f"今日目标：热量 {t['calorie_target']} kcal，蛋白质 {t['protein_g']}g，碳水 {t['carbs_g']}g，脂肪 {t['fat_g']}g。\n"
        f"今日已吃：{eaten}。\n"
        f"当前已摄入：{s['kcal_in']} kcal（剩 {s['kcal_left']} kcal），蛋白质 {s['protein']}g（还差 {max(0, round(t['protein_g'] - s['protein']))}g），"
        f"碳水 {s['carbs']}g，脂肪 {s['fat']}g。\n"
        "请给出 **3 个接地气、中国外卖/便利店/居家快手就能买到或做到的「下一顿搭配方案」**，每个方案列出具体食物份量、预估热量与蛋白质，语言简洁鼓励。"
    )
    res = agent.http_request("POST", "/chat/completions", {
        "model": model,
        "messages": [
            {"role": "system", "content": "你是懂中国饮食习惯的健身营养私教，给出的建议要简单好买、不制造焦虑、直接可照着点餐。"},
            {"role": "user", "content": prompt},
        ],
    }, cfg=cfg, timeout=55)
    reply = str(((res.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    return {"ok": True, "suggestion": reply, "model": model}


def ai_weekly_review(agent, base_dir: str, days: int = 7) -> dict:
    dash = get_dashboard(base_dir, today_str())
    trend = dash["trend"][-max(3, min(30, int(days or 7))):]
    t = dash["targets"]
    logged_cal = [x["kcal_in"] for x in trend if x["kcal_in"] > 0]
    logged_pro = [x["protein"] for x in trend if x["kcal_in"] > 0]
    trained_days = sum(1 for x in trend if x["trained"])
    weights = [(x["date"], x["weight_kg"]) for x in trend if x["weight_kg"] is not None]
    cfg = agent.load_config()
    model = cfg.get("model") or "gpt-4o-mini"

    avg_cal = int(round(sum(logged_cal) / len(logged_cal))) if logged_cal else 0
    avg_pro = int(round(sum(logged_pro) / len(logged_pro))) if logged_pro else 0
    wt_line = f"{weights[0][1]}kg ({weights[0][0]}) → {weights[-1][1]}kg ({weights[-1][0]})" if len(weights) >= 2 else (f"{weights[-1][1]}kg" if weights else "暂无记录")
    heat_line = "、".join(f"{k}{v}组" for k, v in (dash.get("muscle_heat") or {}).items() if v > 0) or "暂无肌群数据"

    prompt = (
        f"请为居家健身小白做一份近 {len(trend)} 天复盘总结：\n"
        f"- 目标：{t['goal_label']}（目标热量 {t['calorie_target']} kcal，目标蛋白 {t['protein_g']}g，每周计划练 {dash['profile'].get('weekly_days', 3)} 天）\n"
        f"- 有记录饮食天数：{len(logged_cal)}/{len(trend)} 天，日均摄入 {avg_cal} kcal，日均蛋白 {avg_pro}g\n"
        f"- 训练打卡天数：{trained_days} 天（当前连续打卡 {dash['summary']['streak_days']} 天），近 7 天肌群分布：{heat_line}\n"
        f"- 体重变化：{wt_line}\n"
        "请用 Markdown 输出：\n1. **本周亮点肯定**\n2. **发现的小问题与肌群/营养均衡建议**\n3. **下周 3 条最容易落地的居家小行动**。"
    )
    res = agent.http_request("POST", "/chat/completions", {
        "model": model,
        "messages": [
            {"role": "system", "content": "你是耐心温暖的居家健身私教，善于鼓励小白坚持，建议具体可执行，控制在 380 字以内。"},
            {"role": "user", "content": prompt},
        ],
    }, cfg=cfg, timeout=60)
    review = str(((res.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    return {"ok": True, "review": review, "model": model}
