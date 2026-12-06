import React from 'react';
import {Platform, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {
  entryRule, shortDate, sourceText, stageLabel,
  type PracticeRules, type Question, type Session,
} from '../../packages/contracts/src/client';
import {courseNames, lessons} from '../../packages/contracts/src/course';
import {Button, styles as ui, theme} from './Report';

const colors = {
  card: '#fffdf6', border: '#ded8c9', wood: '#ae8657',
  moss: '#284d3e', softGreen: '#e7eee0', deepGreen: '#234637', cream: '#fcf4dc',
};

const tabs = [
  {key: 'shelf', label: '题架'}, {key: 'course', label: '课程'},
  {key: 'growth', label: '成长记录'}, {key: 'profile', label: '我的'},
] as const;

export type LearnerTab = typeof tabs[number]['key'];
export type Course = keyof typeof lessons;
export const allCategories = '全部';

type Point = readonly [number, number];
type IconName = LearnerTab | 'arrow' | 'search';
const iconPaths: Record<IconName, readonly (readonly Point[])[]> = {
  shelf: [
    [[3, 20], [21, 20]], [[5, 17], [5, 4], [9, 4], [9, 17], [5, 17]],
    [[12, 17], [12, 4], [15, 4], [15, 17], [12, 17]], [[18, 5], [21, 17]],
  ],
  course: [
    [[12, 6], [9, 4], [3, 4], [3, 18], [8, 18], [12, 20], [16, 18], [21, 18], [21, 4], [15, 4], [12, 6], [12, 20]],
    [[6, 9], [9, 9]], [[15, 9], [18, 9]], [[6, 13], [9, 13]], [[15, 13], [18, 13]],
  ],
  growth: [
    [[4, 4], [4, 19], [21, 19]], [[7, 15], [11, 11], [14, 13], [20, 6]],
    [[16, 6], [20, 6], [20, 10]],
  ],
  profile: [[[4, 20], [4, 18], [6, 15], [9, 14], [15, 14], [18, 15], [20, 18], [20, 20]]],
  arrow: [[[4, 12], [19, 12]], [[13, 6], [19, 12], [13, 18]]],
  search: [[[15, 15], [20, 20]]],
};

function Icon({name, color}: {name: IconName; color: string}) {
  const circle = name === 'profile' ? {size: 8, x: 8, y: 3} : name === 'search' ? {size: 12, x: 4, y: 4} : null;

  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>
    {iconPaths[name].map((path, pathIndex) => path.slice(1).map(([x, y], index) => {
      const [startX, startY] = path[index];
      const length = Math.hypot(x - startX, y - startY) + 1.4;
      return <View key={`${pathIndex}-${index}`} style={[styles.iconLine, {
        width: length, left: (x + startX - length) / 2, top: (y + startY) / 2 - 0.85,
        backgroundColor: color, transform: [{rotate: `${Math.atan2(y - startY, x - startX)}rad`}],
      }]}/>;
    }))}
    {circle && <View style={[
      styles.iconCircle, {width: circle.size, height: circle.size, left: circle.x, top: circle.y, borderColor: color},
    ]}/>}
  </View>;
}

export function LearnerBrand() {
  return <View style={styles.brand}>
    <View style={styles.brandMark}><Icon name="course" color={colors.cream}/></View>
    <Text style={styles.brandText}>开口练</Text>
  </View>;
}

export function LearnerTabs({selected, onSelect}: {selected: LearnerTab; onSelect: (tab: LearnerTab) => void}) {
  return <View style={styles.nav}>
    <View accessibilityRole="tablist" style={styles.navInner}>
      {tabs.map(({key, label}) => {
        const active = key === selected;
        return <Pressable key={key} accessibilityRole="tab" accessibilityLabel={label}
          accessibilityState={{selected: active}} onPress={() => onSelect(key)}
          style={({pressed}) => [styles.tab, pressed && styles.pressed]}>
          <View style={[styles.tabIcon, active && styles.tabIconActive]}>
            <Icon name={key} color={active ? theme.forest : theme.muted}/>
          </View>
          <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

export function BackLink({label, onPress}: {label: string; onPress: () => void}) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({pressed}) => [styles.back, pressed && styles.pressed]}>
    <View style={styles.backArrow}><Icon name="arrow" color={theme.forest}/></View>
    <Text style={styles.backLabel}>{label}</Text>
  </Pressable>;
}

export function LearnerHeading({title, children}: {title: string; children?: React.ReactNode}) {
  return <View style={styles.heading}>
    <Text accessibilityRole="header" style={styles.pageTitle}>{title}</Text>
    {children && <Text style={styles.pageNote}>{children}</Text>}
  </View>;
}

function Action({label, onPress}: {label: string; onPress: () => void}) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({pressed}) => [styles.action, pressed && styles.pressed]}>
    <Text style={styles.actionLabel}>{label}</Text>
    <Icon name="arrow" color={colors.cream}/>
  </Pressable>;
}

function Filter({label, selected, onPress}: {label: string; selected: boolean; onPress: () => void}) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected}} onPress={onPress}
    style={({pressed}) => [styles.filter, selected && styles.filterActive, pressed && styles.pressed]}>
    <Text style={[styles.filterLabel, selected && styles.filterLabelActive]}>{label}</Text>
  </Pressable>;
}

function Books() {
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.books}>
    <View style={styles.booksRow}>
      <View style={[styles.book, styles.slimBook]}><View style={styles.bookRule}/></View>
      <View style={[styles.book, styles.mainBook]}><View style={styles.bookRule}/><View style={styles.bookRule}/></View>
      <View style={[styles.book, styles.leaningBook]}><View style={styles.bookRule}/></View>
    </View>
    <View style={styles.shelfEdge}/>
  </View>;
}

function FeaturedQuestion({question, rules, onPress}: {question: Question; rules: PracticeRules | null; onPress: () => void}) {
  return <View style={styles.feature}>
    <View style={styles.bookCover}>
      <View style={styles.bookCoverText}>
        <Text style={styles.coverCategory}>{question.category}{question.status === 'trial' ? ' · 会议试练' : ''}</Text>
        <Text accessibilityRole="header" style={styles.coverTitle}>{question.title}</Text>
      </View>
      <Books/>
    </View>
    <View style={styles.bookPage}>
      <Text numberOfLines={3} style={ui.body}>{question.body}</Text>
      {rules && <Text style={ui.minor}>{entryRule(rules, 'single')}</Text>}
      {question.attempts > 0 && <Text style={ui.minor}>已练 {question.attempts} 次</Text>}
      <Action label="查看题目并练习" onPress={onPress}/>
    </View>
  </View>;
}

export function QuestionShelf({catalog, rules, search, category, onSearch, onCategory, onPractice, onMock}: {
  catalog: Question[];
  rules: PracticeRules | null;
  search: string;
  category: string;
  onSearch: (value: string) => void;
  onCategory: (value: string) => void;
  onPractice: (id: string) => void;
  onMock: () => void;
}) {
  const categories = [allCategories, ...new Set(catalog.map(question => question.category))];
  const activeCategory = categories.length > 2 && categories.includes(category) ? category : allCategories;
  const query = catalog.length > 1 ? search.trim() : '';
  const featured = catalog.find(question => question.id === 'xj0901') ?? catalog[0];
  const showFeature = featured && !query && activeCategory === allCategories;
  const matching = catalog.filter(question =>
    (activeCategory === allCategories || question.category === activeCategory)
    && (question.title + question.body).includes(query)
    && (!showFeature || question.id !== featured.id),
  );

  return <>
    <LearnerHeading title="题架">{catalog.length ? `${catalog.length} 道题可练习` : '暂无可练习的题目'}</LearnerHeading>
    {showFeature && <FeaturedQuestion question={featured} rules={rules} onPress={() => onPractice(featured.id)}/>}
    {catalog.length >= 3 && <RecordRow title="三题模考"
      caption={rules ? entryRule(rules, 'mock') : '可以逐题思考，也可以先集中思考。'}
      action="开始三题模考" onPress={onMock}/>}
    {catalog.length > 1 && <View style={styles.browse}>
      <View style={styles.search}>
        <Icon name="search" color={theme.muted}/>
        <TextInput accessibilityLabel="搜索题目" placeholder="搜索题目" placeholderTextColor={theme.muted}
          returnKeyType="search" style={styles.searchInput} value={search} onChangeText={onSearch}/>
      </View>
      {categories.length > 2 && <View style={styles.filters}>
        {categories.map(value => <Filter key={value} label={value} selected={activeCategory === value} onPress={() => onCategory(value)}/>)}
      </View>}
      {matching.map(question => <RecordRow key={question.id} title={question.title}
        caption={`${question.category} · ${sourceText(question.source)}${question.status === 'trial' ? ' · 会议试练' : ''}`}
        status={question.attempts ? `已练 ${question.attempts} 次` : undefined} action="查看题目并练习"
        onPress={() => onPractice(question.id)}/>)}
      {!matching.length && !showFeature && <Text style={ui.body}>没有找到符合条件的题目。</Text>}
    </View>}
  </>;
}

export function CourseGuide({course, onSelect, onPractice}: {
  course: Course; onSelect: (course: Course) => void; onPractice?: () => void;
}) {
  return <>
    <LearnerHeading title="课程">按题型学习作答方法</LearnerHeading>
    <View style={styles.filters}>
      {(Object.keys(lessons) as Course[]).map(key =>
        <Filter key={key} label={courseNames[key]} selected={key === course} onPress={() => onSelect(key)}/>)}
    </View>
    <View style={styles.lesson}>
      {lessons[course].map((lesson, index) => <View key={lesson.title} style={[styles.lessonRow, index > 0 && styles.rule]}>
        <Text accessibilityRole="header" style={ui.sub}>{lesson.title}</Text>
        <Text style={ui.body}>{lesson.text}</Text>
      </View>)}
    </View>
    {onPractice && <Action label="去题架练一题" onPress={onPractice}/>}
  </>;
}

function RecordRow({title, caption, status, action, onPress, disabled = false}: {
  title: string; caption: string; status?: string; action: string; onPress: () => void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}}
    accessibilityLabel={[title, caption, status, action].filter(Boolean).join('，')}
    disabled={disabled} onPress={onPress}
    style={({pressed}) => [styles.record, (disabled || pressed) && styles.pressed]}>
    <View style={styles.recordTitle}>
      <Text style={ui.sub}>{title}</Text>
      <Text style={ui.minor}>{caption}</Text>
      {status && <Text style={styles.recordStatus}>{status}</Text>}
    </View>
    <Icon name="arrow" color={theme.forest}/>
  </Pressable>;
}

export function PracticeHistory({history, onOpen, onPractice, busy}: {
  history: Session[]; onOpen: (id: string) => void; onPractice: () => void; busy: boolean;
}) {
  if (!history.length) return <View style={styles.empty}>
    <Text style={ui.sub}>还没有新的练习记录</Text>
    <Text style={ui.body}>完成一次作答后，可以在这里看回放和点评。</Text>
    <Button label="去题架" onPress={onPractice}/>
  </View>;

  return <>
    {history.map(session => <RecordRow key={session.id}
      title={session.mode === 'mock' ? '三题模考' : session.items?.[0]?.snapshot.title || '单题练习'}
      caption={shortDate(session.startedAt)} status={stageLabel(session.state)} action="查看作答"
      onPress={() => onOpen(session.id)} disabled={busy}/>)}
  </>;
}

const styles = StyleSheet.create({
  brand: {flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 9},
  brandMark: {width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.deepGreen},
  brandText: {color: theme.forest, fontSize: 16, fontWeight: '800', letterSpacing: 1},
  icon: {width: 24, height: 24, flexShrink: 0},
  iconLine: {position: 'absolute', height: 1.7, borderRadius: 1},
  iconCircle: {position: 'absolute', borderWidth: 1.7, borderRadius: 12},
  nav: {backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#d1cbbd'},
  navInner: {flexDirection: 'row', width: '100%', maxWidth: 660, alignSelf: 'center', paddingHorizontal: 8, paddingVertical: 5},
  tab: {flex: 1, minHeight: 55, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center', gap: 2},
  tabIcon: {minWidth: 49, height: 29, borderRadius: 15, justifyContent: 'center', alignItems: 'center'},
  tabIconActive: {backgroundColor: colors.softGreen},
  tabLabel: {fontSize: 12, color: theme.muted, fontWeight: '500', textAlign: 'center'},
  tabLabelActive: {color: theme.forest, fontWeight: '800'},
  back: {minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, paddingRight: 8},
  backArrow: {transform: [{rotate: '180deg'}]},
  backLabel: {color: theme.forest, fontWeight: '700', fontSize: 15},
  heading: {gap: 5, paddingBottom: 4},
  pageTitle: {fontSize: 37, lineHeight: 48, fontWeight: '800', color: theme.forest,
    fontFamily: Platform.select({ios: 'Songti SC', android: 'serif'})},
  pageNote: {fontSize: 15, color: theme.muted, lineHeight: 23},
  action: {minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
    backgroundColor: colors.deepGreen, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 11},
  actionLabel: {fontSize: 16, fontWeight: '700', color: colors.cream, flexShrink: 1},
  pressed: {opacity: 0.7},
  filters: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  filter: {minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.card, borderRadius: 22, paddingHorizontal: 13, paddingVertical: 7},
  filterActive: {backgroundColor: colors.deepGreen, borderColor: colors.deepGreen},
  filterLabel: {fontSize: 14, fontWeight: '600', color: theme.forest},
  filterLabelActive: {color: colors.cream},
  feature: {borderRadius: 18, borderWidth: 1, borderColor: colors.border, overflow: 'hidden'},
  bookCover: {gap: 9, paddingHorizontal: 18, paddingVertical: 21, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', backgroundColor: colors.moss, borderBottomWidth: 3, borderBottomColor: colors.wood},
  bookCoverText: {flex: 1, gap: 7},
  coverCategory: {fontSize: 13, fontWeight: '600', color: '#e0ead9'},
  coverTitle: {fontSize: 26, lineHeight: 34, fontWeight: '800', color: colors.cream,
    fontFamily: Platform.select({ios: 'Songti SC', android: 'serif'})},
  books: {width: 66, opacity: 0.95},
  booksRow: {height: 53, flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', gap: 2},
  book: {width: 16, borderWidth: 1, borderColor: '#d3bf95', backgroundColor: '#e9d9b6', borderTopWidth: 4,
    borderBottomWidth: 3, borderRadius: 3, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 9, gap: 3},
  slimBook: {width: 12, height: 38, backgroundColor: '#c6b588'},
  mainBook: {height: 53},
  leaningBook: {height: 42, marginLeft: 3, marginRight: 4, transform: [{rotate: '-14deg'}]},
  bookRule: {height: 1, width: '65%', backgroundColor: '#867454'},
  shelfEdge: {height: 4, borderRadius: 2, backgroundColor: '#b98d60'},
  bookPage: {backgroundColor: colors.card, padding: 17, gap: 11},
  browse: {gap: 10},
  search: {flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingLeft: 12,
    borderWidth: 1, borderColor: colors.border, borderRadius: 11, backgroundColor: colors.card},
  searchInput: {color: theme.ink, flex: 1, minHeight: 46, paddingHorizontal: 7, paddingVertical: 8, fontSize: 16},
  lesson: {paddingHorizontal: 17, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 14},
  lessonRow: {gap: 6, paddingVertical: 16},
  rule: {borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth},
  record: {padding: 15, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.card,
    borderWidth: 1, borderColor: colors.border, borderRadius: 13},
  recordTitle: {flex: 1, gap: 4},
  recordStatus: {alignSelf: 'flex-start', fontSize: 12, lineHeight: 18, color: theme.forest,
    backgroundColor: colors.softGreen, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1},
  empty: {padding: 17, gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.card},
});
