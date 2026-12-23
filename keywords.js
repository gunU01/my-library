// General genres only. Personal ones come from the private repository through applyLabels.
const GENRES = ['로맨스', '로판', '판타지'];

// Genre keywords offered as buttons. Anything else a work uses shows up under "내 키워드".
const KEYWORDS = {
  '판타지': [
    ['장르/배경', '현대판타지 퓨전판타지 정통판타지 게임판타지 신무협 전통무협 대체역사 아포칼립스'],
    ['소재', '동료/케미 회귀물 빙의물 환생물 상태창/시스템 착각물 생존물 성장물 레이드물 연예계물 재벌물 스포츠물 직업물 전쟁물 차원이동물 귀환물 탑등반물 성좌물'],
    ['주인공', '절대선 빌런캐 희생캐 망나니 계략캐 외유내강캐 사연캐 얼굴천재 천재 먼치킨'],
    ['직업', '헌터 배우 아이돌 소드마스터 마법사 왕족/귀족 마왕 천마 회사원 운동선수 군인 매니저 예술가 BJ/스트리머 기사/성기사 정령사 네크로맨서 용병'],
    ['분위기/기타', '연재중 연재완결 코믹/개그물'],
  ],
};
const GENERAL_KEYWORDS = { ...KEYWORDS };

// `labels` is labels.json of the private repository: every genre in order, and the keyword tables of
// the personal ones, which come first. Anything of another shape is ignored.
function applyLabels(labels) {
  const words = list => Array.isArray(list) && list.every(w => typeof w === 'string');
  if (!words(labels?.genres) || !Object.values(labels.keywords ?? {}).every(rows => Array.isArray(rows) && rows.every(words))) return;
  GENRES.splice(0, GENRES.length, ...labels.genres);
  for (const name of Object.keys(KEYWORDS)) delete KEYWORDS[name];
  Object.assign(KEYWORDS, labels.keywords, GENERAL_KEYWORDS);
}

// Keywords offered on B shelf notes, as rows of [group, 'word word ...'] like KEYWORDS above.
const NOTE_KEYWORDS = {
  세계관: [
    ['배경', '중세 근대 현대 근미래 동양풍 서양풍 무협풍 이세계 학원 제국 왕국 도시국가 섬'],
    ['요소', '마법 마나 정령 용 신 악마 천사 길드 기사단 던전 헌터 게이트 계약 서약 다종족 초능력 이능력 주술 소환 신수 요괴 뱀파이어 늑대인간 몬스터 마석 마도구 마법학원 영혼 환생 시간여행 평행세계 금기술법'],
    ['사이버펑크', '사이버네틱 의체 인공지능 해커 가상현실 네온도시 메가코퍼 드론 데이터 감시 전뇌 용병조직'],
    ['스팀펑크', '증기기관 태엽장치 비행선 증기갑옷 오토마톤 황동 기계도시 연금술 굴뚝도시 발명가'],
    ['분위기', '전쟁 평화 혁명 몰락 음모 금기 저주 아포칼립스 디스토피아 유토피아'],
    ['사회', '신분제 계급사회 종교 비밀결사 황실 귀족사회 교역 현대사회 대기업 재벌 정부 경찰국가 감시사회 조직범죄 언론 인터넷 연예계 학교사회 빈민가 노동계급 도시전설'],
  ],
  캐릭터: [
    ['성별', '남자 여자 논바이너리 불명'],
    ['나이대', '아이 10대 20대 30대 40대 50대 60대이상 불사'],
    ['외형', '장발 단발 흑발 백발 은발 금발 적안 청안 장신 단신 근육질 마른체형 미형 동안 노안 흉터 안대'],
    ['성격', '다정 냉정 츤데레 능글 순진 소심 대범 쾌활 집착 무심 예민 낙천 과묵 호전적 영리 고집 신중 변덕 헌신 오만 광기'],
    ['역할', '악역 흑막 안티히어로 엑스트라'],
    ['직업(판타지)', '기사 마법사 귀족 왕족 용병 학자 암살자 사서 상인 성직자'],
    ['직업(현대)', '학생 대학생 회사원 공무원 교사 교수 의사 간호사 경찰 형사 검사 변호사 군인 소방관 기자 작가 아이돌 배우 가수 모델 운동선수 요리사 바리스타 재벌 사업가 비서 해커 개발자 연구원 스파이 조직원 탐정 프리랜서 유튜버'],
    ['설정', '천재 노력파 회귀 빙의 환생 인외 몰락가문 고아 비밀 기억상실 저주받음'],
  ],
};
