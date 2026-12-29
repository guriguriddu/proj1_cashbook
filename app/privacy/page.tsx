// 개인정보처리방침 (구글 OAuth 앱 게시용 공개 페이지)
export const metadata = { title: '개인정보처리방침 - 캐시북' };

export default function PrivacyPage() {
  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '32px 20px', lineHeight: 1.7, fontSize: 15, color: '#111', background: '#fff' }}>
      <h1 style={{ fontSize: 22, marginBottom: 16 }}>캐시북 개인정보처리방침</h1>
      <p>캐시북은 개인이 자신의 가계부를 관리하기 위해 만든 서비스입니다.</p>
      <h2 style={{ fontSize: 17, marginTop: 24 }}>수집·이용하는 정보</h2>
      <ul>
        <li>로그인 계정 정보(이메일)와 사용자가 입력하거나 가져온 지출 내역</li>
        <li>Gmail: 뱅크샐러드 내보내기 메일(export-noreply@banksalad.com)의 첨부파일을 읽어 지출 내역을 가져오고, 사용자 본인에게 알림 메일을 보내는 데에만 사용합니다. 그 밖의 메일은 읽거나 저장하지 않습니다.</li>
        <li>카카오톡: 사용자 본인에게 &lsquo;나에게 보내기&rsquo; 알림 메시지를 보내는 데에만 사용합니다.</li>
      </ul>
      <h2 style={{ fontSize: 17, marginTop: 24 }}>보관과 삭제</h2>
      <p>데이터는 Supabase에 저장되며, 본인만 접근할 수 있습니다. 연결 해제나 데이터 삭제를 원하면 앱에서 연결을 끊거나 아래 연락처로 요청할 수 있습니다. 제3자에게 제공하지 않습니다.</p>
      <h2 style={{ fontSize: 17, marginTop: 24 }}>Google 사용자 데이터</h2>
      <p>Google API로 받은 정보의 사용과 다른 앱으로의 전송은 Google API 서비스 사용자 데이터 정책(제한적 사용 요건 포함)을 따릅니다.</p>
      <h2 style={{ fontSize: 17, marginTop: 24 }}>연락처</h2>
      <p>hongsj92000@gmail.com</p>
    </main>
  );
}
