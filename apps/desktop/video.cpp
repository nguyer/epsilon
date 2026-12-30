// One local Media Foundation player per audience window. Only the trusted
// Electron main process selects the file and the owner window.
#define NOMINMAX
#include <windows.h>
#include <mfplay.h>
#include <mferror.h>
#include <cstdio>
#include <atomic>
#include <mutex>
#include <deque>
#include <chrono>
#include <algorithm>
#include <cmath>
#include <thread>
#include <string>
#include <iostream>
#pragma comment(lib,"mfplay.lib")
#pragma comment(lib,"mfuuid.lib")
#pragma comment(lib,"ole32.lib")
#pragma comment(lib,"user32.lib")

static std::mutex seekLock;
static std::deque<long long> seeks;
static HWND surface, owner;
static IMFPMediaPlayer *player;
static double rect[5]={0,0,1,1,0};
static std::atomic<bool> started(false);
static void event(const char* name){puts(name);fflush(stdout);}
static LONGLONG nowTicks(){
    FILETIME t;GetSystemTimePreciseAsFileTime(&t);
    ULARGE_INTEGER value;
    value.LowPart=t.dwLowDateTime;value.HighPart=t.dwHighDateTime;
    return value.QuadPart-116444736000000000LL;
}
// Timestamp the media position at the source, before IPC and UI delays.
using Clock = std::chrono::steady_clock;
static std::atomic<long long> cueUs{0};
static long long monotonicUs(){
    return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now().time_since_epoch()).count();
}
static std::atomic<long long> issuedUs{0};
static void sample(){
    const auto cue=cueUs.load();
    if(!cue||!issuedUs.load())return;
    const auto before=monotonicUs();
    const auto elapsed=before-cue;
    static long long next=250000;
    if(elapsed>1400000){cueUs=0;return;}
    if(elapsed<next)return;
    next=elapsed+300000;
    PROPVARIANT value{};
    if(FAILED(player->GetPosition(MFP_POSITIONTYPE_100NS,&value)))return;
    const auto after=monotonicUs();
    if(value.vt==VT_I8 && value.hVal.QuadPart>0 && after-before<10000){
        printf("position %.3f %.3f %.3f\n",value.hVal.QuadPart/10000.0,((before+after)/2-cue)/1000.0,(cue-issuedUs.load())/1000.0);
        fflush(stdout);
    }
    PropVariantClear(&value);
}
static void position(){
    if(!IsWindow(owner)){PostQuitMessage(0);return;}
    if(IsIconic(owner)||!IsWindowVisible(owner)||rect[4]<=0){
        if(IsWindowVisible(surface)) ShowWindow(surface,SW_HIDE);
        return;
    }
    RECT r; GetClientRect(owner,&r);POINT p={0,0};ClientToScreen(owner,&p);
    int width=r.right,height=r.bottom;
    SetLayeredWindowAttributes(surface,0,BYTE(rect[4]*255),LWA_ALPHA);
    SetWindowPos(surface,nullptr,p.x+int(rect[0]*width),p.y+int(rect[1]*height),
        int(rect[2]*width),int(rect[3]*height),SWP_NOACTIVATE|SWP_NOZORDER|SWP_SHOWWINDOW);
}
struct Events final: IMFPMediaPlayerCallback {
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** result) override {
        if(riid==__uuidof(IUnknown)||riid==__uuidof(IMFPMediaPlayerCallback)){
            *result=this;AddRef();return S_OK;
        }
        *result=nullptr;return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override{return 2;}
    ULONG STDMETHODCALLTYPE Release() override{return 1;}
    void STDMETHODCALLTYPE OnMediaPlayerEvent(MFP_EVENT_HEADER* e) override {
        if(FAILED(e->hrEvent)||e->eEventType==MFP_EVENT_TYPE_ERROR){event("error");return;}
        switch(e->eEventType){
        case MFP_EVENT_TYPE_MEDIAITEM_SET:{
            SIZE size;
            if(FAILED(e->pMediaPlayer->GetNativeVideoSize(&size,nullptr))||!size.cx)event("error");
            else event("ready");
            break;
        }
        case MFP_EVENT_TYPE_PLAYBACK_ENDED:cueUs=0;event("ended");break;
        case MFP_EVENT_TYPE_POSITION_SET:{
            std::lock_guard<std::mutex> lock(seekLock);
            if(!seeks.empty()){
                auto id=seeks.front();
                seeks.pop_front();
                if(id>0){printf("seeked:%lld\n",id);fflush(stdout);}
            }
            break;
        }
        case MFP_EVENT_TYPE_PLAY:event("playing");break;
        default:break;
        }
    }
};
static Events events;
static HANDLE cancelled;
static void schedule(long long at,int lead,bool initial=true){
    CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    // Schedule on a dedicated MTA thread. Convert wall time to a relative
    // timer once so clock adjustments cannot retime a queued start.
    HANDLE timer=CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
    if(!timer)timer=CreateWaitableTimerW(nullptr,TRUE,nullptr);
    if(!timer){event("error");return;}
    const auto until=at*10000-nowTicks();
    if(initial)cueUs=monotonicUs()+until/10;
    LARGE_INTEGER due;due.QuadPart=std::min<LONGLONG>(-1,lead*10000LL-until);
    HANDLE waits[] = {cancelled,timer};
    if(!SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE))event("error");
    else {
        const DWORD result=WaitForMultipleObjects(2,waits,FALSE,6000);
        if(result==WAIT_OBJECT_0+1){
            issuedUs=monotonicUs();
            if(FAILED(player->Play()))event("error");
        }
        else if(result!=WAIT_OBJECT_0)event("error");
    }
    CoUninitialize();
    CloseHandle(timer);
}
static void commands(){
    CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    std::thread start;
    std::string line;
    while(std::getline(std::cin,line)){
        long long at,ticks,prepare=0;int mute,playing,lead=0,resume=0;
        if(sscanf_s(line.c_str(),"start %lld %d %d",&at,&mute,&lead)>=2 && !started.exchange(true)){
            player->SetMute(mute!=0);
            start=std::thread(schedule,at,std::clamp(lead,0,100),true);
        }else if(sscanf_s(line.c_str(),"transport %lld %lld %d %d %lld %d",&at,&ticks,&playing,&lead,&prepare,&resume)>=4 && started){
            SetEvent(cancelled);
            if(start.joinable())start.join();
            ResetEvent(cancelled);
            cueUs=0; // A manual seek ends the initial startup measurement.
            MFP_MEDIAPLAYER_STATE state;
            if(SUCCEEDED(player->GetState(&state)) && state==MFP_MEDIAPLAYER_STATE_PLAYING)
                player->Pause();
            if(resume && playing){
                start=std::thread(schedule,at,std::clamp(lead,0,100),false);
                continue;
            }
            {
                std::lock_guard<std::mutex> lock(seekLock);
                seeks.push_back(prepare);
            }
            PROPVARIANT value{};
            value.vt=VT_I8;
            value.hVal.QuadPart=ticks;
            if(FAILED(player->SetPosition(MFP_POSITIONTYPE_100NS,&value)))event("error");
            else if(playing)start=std::thread(schedule,at,std::clamp(lead,0,100),false);
        }else if(sscanf_s(line.c_str(),"mute %d",&mute)==1)player->SetMute(mute!=0);
        else if(line.rfind("rect ",0)==0){
            auto text=new std::string(line);
            if(!PostMessage(surface,WM_APP,0,(LPARAM)text))delete text;
        }else if(line=="stop")break;
    }
    SetEvent(cancelled);
    if(start.joinable())start.join();
    PostMessage(surface,WM_CLOSE,0,0);
    CoUninitialize();
}
static LRESULT CALLBACK proc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
    switch(msg){
    case WM_APP:{
        auto s=(std::string*)lp;
        sscanf_s(s->c_str(),"rect %lf %lf %lf %lf %lf",rect,rect+1,rect+2,rect+3,rect+4);
        delete s;position();return 0;
    }
    case WM_TIMER:position();sample();return 0;
    case WM_SIZE:if(player)player->UpdateVideo();break;
    case WM_NCHITTEST:return HTTRANSPARENT;
    case WM_DESTROY:PostQuitMessage(0);return 0;
    }
    return DefWindowProcW(w,msg,wp,lp);
}
int wmain(int argc,wchar_t** argv){
    if(argc!=3)return 2;
    owner=(HWND)_wcstoui64(argv[1],nullptr,10);
    if(!IsWindow(owner))return 3;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    WNDCLASSW wc={};wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"EpsilonVideo";wc.lpfnWndProc=proc;
    RegisterClassW(&wc);
    surface=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW|WS_EX_LAYERED|WS_EX_TRANSPARENT,
        wc.lpszClassName,L"",WS_POPUP,0,0,640,360,owner,nullptr,wc.hInstance,nullptr);
    if(!surface||FAILED(MFPCreateMediaPlayer(argv[2],FALSE,MFP_OPTION_NONE,&events,surface,&player))){
        event("error");return 4;
    }
    cancelled=CreateEvent(nullptr,TRUE,FALSE,nullptr);
    if(!cancelled)return 4;
    SetTimer(surface,1,60,nullptr);
    std::thread(commands).detach();
    MSG msg;while(GetMessage(&msg,nullptr,0,0)>0){TranslateMessage(&msg);DispatchMessage(&msg);}
    player->Shutdown();
    return 0;
}
