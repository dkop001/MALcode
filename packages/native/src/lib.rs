#![allow(non_snake_case, unused_variables, unused_imports, dead_code)]

use napi::bindgen_prelude::*;
use napi_derive::napi;
use png::Encoder;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[napi(object)]
pub struct Rect {
  pub x: f64,
  pub y: f64,
  pub w: f64,
  pub h: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[napi(object)]
pub struct WindowInfo {
  pub id: String,
  pub title: String,
  pub app_name: String,
  pub bounds: Rect,
  pub display_id: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[napi(object)]
pub struct CaptureResult {
  pub png: String,
  pub width: i32,
  pub height: i32,
  pub scale_factor: f64,
  pub display_id: i32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[napi(object)]
pub struct AxNode {
  pub role: String,
  pub name: String,
  pub value: Option<String>,
  pub bounds: Rect,
  pub children: Vec<AxNode>,
  pub actionable: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[napi(object)]
pub struct PermissionState {
  pub screen: bool,
  pub accessibility: bool,
  pub input: bool,
}

fn xcap_err(e: xcap::XCapError) -> napi::Error {
  napi::Error::from_reason(format!("xcap: {}", e))
}

fn encode_rgba_to_png(rgba: &[u8], width: u32, height: u32) -> napi::Result<Vec<u8>> {
  let mut buf: Vec<u8> = Vec::new();
  {
    let mut encoder = Encoder::new(&mut buf, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder
      .write_header()
      .map_err(|e| napi::Error::from_reason(format!("png header: {}", e)))?;
    writer
      .write_image_data(rgba)
      .map_err(|e| napi::Error::from_reason(format!("png data: {}", e)))?;
  }
  Ok(buf)
}

fn crop_rgba(raw: &[u8], width: u32, height: u32, x: u32, y: u32, w: u32, h: u32) -> Vec<u8> {
  let mut out = Vec::with_capacity((w * h * 4) as usize);
  let row_bytes = width as usize * 4;
  for row in y..(y + h).min(height) {
    let row_start = (row * width + x) as usize * 4;
    let row_end = row_start + (w as usize * 4);
    if row_end <= row_bytes {
      out.extend_from_slice(&raw[row_start..row_end]);
    }
  }
  out
}

fn rect_to_ax(x: i32, y: i32, w: i32, h: i32) -> Rect {
  Rect { x: x as f64, y: y as f64, w: w as f64, h: h as f64 }
}

#[cfg(target_os = "windows")]
mod platform {
  use super::{xcap_err, rect_to_ax, CaptureResult, Rect, WindowInfo, AxNode, PermissionState, encode_rgba_to_png, crop_rgba};
  use napi::bindgen_prelude::*;
  use windows::Win32::Foundation::{HWND, RECT};
  use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoInitializeEx};
  use windows::Win32::UI::Accessibility::*;
  use windows::Win32::UI::Input::KeyboardAndMouse::*;
  use windows::Win32::UI::WindowsAndMessaging::*;

  // ---------------------------------------------------------------------------
  // Input (mouse_event / keybd_event, physical pixels)
  // ---------------------------------------------------------------------------

  pub fn move_mouse(x: f64, y: f64) -> napi::Result<()> {
    unsafe {
      let _ = SetCursorPos(x as i32, y as i32);
    }
    Ok(())
  }

  fn mouse_flags(button: &str) -> (MOUSE_EVENT_FLAGS, MOUSE_EVENT_FLAGS) {
    match button {
      "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
      "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
      _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    }
  }

  pub fn click(x: f64, y: f64, button: &str, count: i32) -> napi::Result<()> {
    move_mouse(x, y)?;
    let (down, up) = mouse_flags(button);
    for _ in 0..count.max(1) {
      unsafe {
        mouse_event(down, 0, 0, 0, 0);
        mouse_event(up, 0, 0, 0, 0);
      }
    }
    Ok(())
  }

  pub fn type_text(text: String) -> napi::Result<()> {
    unsafe {
      for ch in text.chars() {
        // Convert char to virtual key
        let vk = VkKeyScanW(ch as u16);
        if vk != -1 {
          let vk_byte = (vk & 0xFF) as u8;
          keybd_event(vk_byte, 0, KEYBD_EVENT_FLAGS(0), 0);
          keybd_event(vk_byte, 0, KEYEVENTF_KEYUP, 0);
        } else {
          // Fallback: skip unsupported chars
          continue;
        }
      }
    }
    Ok(())
  }

  pub fn press_key(key: String, modifiers: Vec<String>) -> napi::Result<()> {
    unsafe {
      let vk_of = |m: &str| -> Option<u8> {
        match m {
          "control" => Some(VK_CONTROL.0 as u8),
          "shift" => Some(VK_SHIFT.0 as u8),
          "alt" => Some(VK_MENU.0 as u8),
          "command" | "meta" => Some(VK_LWIN.0 as u8),
          _ => None,
        }
      };

      // Press modifiers down
      for m in &modifiers {
        if let Some(vk) = vk_of(m) {
          keybd_event(vk, 0, KEYBD_EVENT_FLAGS(0), 0);
        }
      }

      // Determine key vk
      let vk = match key.as_str() {
        "enter" => VK_RETURN.0 as u8,
        "tab" => VK_TAB.0 as u8,
        "esc" | "escape" => VK_ESCAPE.0 as u8,
        "space" => VK_SPACE.0 as u8,
        "backspace" => VK_BACK.0 as u8,
        "delete" => VK_DELETE.0 as u8,
        "up" => VK_UP.0 as u8,
        "down" => VK_DOWN.0 as u8,
        "left" => VK_LEFT.0 as u8,
        "right" => VK_RIGHT.0 as u8,
        "home" => VK_HOME.0 as u8,
        "end" => VK_END.0 as u8,
        "pageup" => VK_PRIOR.0 as u8,
        "pagedown" => VK_NEXT.0 as u8,
        k if k.len() == 1 => (VkKeyScanW(k.chars().next().unwrap() as u16) & 0xFF) as u8,
        _ => 0,
      };

      if vk != 0 {
        keybd_event(vk, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
      }

      // Release modifiers (reverse order)
      for m in modifiers.iter().rev() {
        if let Some(vk) = vk_of(m) {
          keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
        }
      }
    }
    Ok(())
  }

  pub fn scroll(dx: f64, dy: f64) -> napi::Result<()> {
    unsafe {
      if dx != 0.0 {
        mouse_event(MOUSEEVENTF_HWHEEL, 0, 0, (dx * 120.0) as i32, 0);
      }
      if dy != 0.0 {
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, (dy * 120.0) as i32, 0);
      }
    }
    Ok(())
  }

  // ---------------------------------------------------------------------------
  // Accessibility (UIA)
  // ---------------------------------------------------------------------------

  fn uia_role(ctrl_type: i32) -> &'static str {
    match ctrl_type {
      50 => "Button",
      51 => "Calendar",
      52 => "CheckBox",
      53 => "ComboBox",
      54 => "Edit",
      55 => "Hyperlink",
      56 => "Image",
      57 => "ListItem",
      58 => "List",
      59 => "Menu",
      60 => "MenuBar",
      61 => "MenuItem",
      62 => "Pane",
      63 => "ProgressBar",
      64 => "RadioButton",
      65 => "ScrollBar",
      66 => "SemanticZoom",
      67 => "Separator",
      68 => "Slider",
      69 => "Spinner",
      70 => "SplitButton",
      71 => "StatusBar",
      72 => "Tab",
      73 => "TabItem",
      74 => "Text",
      75 => "Thumb",
      76 => "TitleBar",
      77 => "ToolBar",
      78 => "ToolTip",
      79 => "Tree",
      80 => "TreeItem",
      81 => "Window",
      _ => "Unknown",
    }
  }

  fn ax_node_from_element(
    uia: &IUIAutomation,
    elem: &IUIAutomationElement,
    depth: i32,
  ) -> napi::Result<AxNode> {
    unsafe {
      // Role
      let ctrl_type: UIA_CONTROLTYPE_ID = elem
        .CurrentControlType()
        .map_err(|e| napi::Error::from_reason(format!("{:?}", e)))?;
      let role = uia_role(ctrl_type.0 as i32).to_string();

      // Name
      let name: windows::core::BSTR = elem.CurrentName().unwrap_or_default();
      let name: String = name.to_string();

      let value: Option<String> = None;

      // Bounding rectangle
      let rect: RECT = elem.CurrentBoundingRectangle().unwrap_or_default();
      let bounds = rect_to_ax(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);

      // Actionable
      let is_control: bool = elem
        .CurrentIsControlElement()
        .map(|b| b.as_bool())
        .unwrap_or(false);
      let actionable =
        matches!(ctrl_type.0 as i32, 50 | 52 | 54 | 55 | 64 | 68 | 72 | 74 | 81) && is_control;

      // Children (depth limited)
      let mut children: Vec<AxNode> = Vec::new();
      if depth < 3 {
        let walker: IUIAutomationTreeWalker = uia
          .ControlViewWalker()
          .map_err(|e| napi::Error::from_reason(format!("{:?}", e)))?;
        let mut child: Option<IUIAutomationElement> = walker.GetFirstChildElement(elem).ok();
        while let Some(c) = child {
          if let Ok(cn) = ax_node_from_element(uia, &c, depth + 1) {
            children.push(cn);
          }
          let mut next: Option<IUIAutomationElement> = None;
          let _ = w_get_next_sibling(&walker, &c, &mut next);
          child = next;
        }
      }

      Ok(AxNode { role, name, value, bounds, children, actionable })
    }
  }

  fn w_get_next_sibling(
    walker: &IUIAutomationTreeWalker,
    elem: &IUIAutomationElement,
    next: &mut Option<IUIAutomationElement>,
  ) {
    unsafe {
      *next = walker.GetNextSiblingElement(elem).ok();
    }
  }

  pub fn list_windows() -> napi::Result<Vec<WindowInfo>> {
    let mut out: Vec<WindowInfo> = vec![];
    let wins = xcap::Window::all().map_err(xcap_err)?;
    for w in wins {
      let id = w.id().unwrap_or(0);
      let title = w.title().unwrap_or_default();
      let hwnd = HWND((id as usize) as *mut std::ffi::c_void);
      let mut rect: RECT = unsafe { std::mem::zeroed() };
      let _ = unsafe { GetWindowRect(hwnd, &mut rect) };
      out.push(WindowInfo {
        id: id.to_string(),
        title,
        app_name: String::new(),
        bounds: rect_to_ax(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top),
        display_id: 0,
      });
    }
    Ok(out)
  }

  pub fn capture_screen(display_id: Option<i32>) -> napi::Result<CaptureResult> {
    let monitors = xcap::Monitor::all().map_err(xcap_err)?;
    let monitor = match display_id {
      Some(id) => monitors
        .into_iter()
        .find(|m| m.id().unwrap_or(0) as i32 == id),
      None => monitors.into_iter().next(),
    };
    let monitor = match monitor {
      Some(m) => m,
      None => return Err(napi::Error::from_reason("no monitor found")),
    };
    let img = monitor.capture_image().map_err(xcap_err)?;
    let (w, h) = (img.width() as i32, img.height() as i32);
    let raw = img.into_raw();
    let png = super::encode_rgba_to_png(&raw, w as u32, h as u32)?;
    Ok(CaptureResult {
      png: base64::encode(&png),
      width: w,
      height: h,
      scale_factor: 1.0,
      display_id: monitor.id().unwrap_or(0) as i32,
    })
  }

  pub fn capture_window(window_id: String) -> napi::Result<CaptureResult> {
    let id: u32 = window_id
      .parse()
      .map_err(|_| napi::Error::from_reason("invalid window id"))?;
    let windows = xcap::Window::all().map_err(xcap_err)?;
    let win = windows.into_iter().find(|w| w.id().unwrap_or(0) == id);
    let win = match win {
      Some(w) => w,
      None => return Err(napi::Error::from_reason("window not found")),
    };
    let img = win.capture_image().map_err(xcap_err)?;
    let (w, h) = (img.width() as i32, img.height() as i32);
    let raw = img.into_raw();
    let png = super::encode_rgba_to_png(&raw, w as u32, h as u32)?;
    Ok(CaptureResult {
      png: base64::encode(&png),
      width: w,
      height: h,
      scale_factor: 1.0,
      display_id: 0,
    })
  }

  pub fn capture_region(rect: Rect, _display_id: Option<i32>) -> napi::Result<CaptureResult> {
    let monitors = xcap::Monitor::all().map_err(xcap_err)?;
    let monitor = monitors
      .into_iter()
      .next()
      .ok_or_else(|| napi::Error::from_reason("no monitor"))?;
    let full = monitor.capture_image().map_err(xcap_err)?;
    let fw = full.width() as u32;
    let fh = full.height() as u32;
    let raw = full.into_raw();
    let cropped = super::crop_rgba(&raw, fw, fh, rect.x as u32, rect.y as u32, rect.w as u32, rect.h as u32);
    let (w, h) = (rect.w as i32, rect.h as i32);
    let png = super::encode_rgba_to_png(&cropped, w as u32, h as u32)?;
    Ok(CaptureResult {
      png: base64::encode(&png),
      width: w,
      height: h,
      scale_factor: 1.0,
      display_id: monitor.id().unwrap_or(0) as i32,
    })
  }

  pub fn get_accessibility_tree(
    _window_id: Option<String>,
    _max_depth: Option<i32>,
  ) -> napi::Result<Option<AxNode>> {
    unsafe {
      let _ = CoInitializeEx(None, windows::Win32::System::Com::COINIT(0x2));
      let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
        .ok()
        .ok_or_else(|| napi::Error::from_reason("UIA not available"))?;

      let focused: Option<IUIAutomationElement> = uia.GetFocusedElement().ok();
      let elem = focused.ok_or_else(|| napi::Error::from_reason("no focused element"))?;

      Ok(Some(ax_node_from_element(&uia, &elem, 0)?))
    }
  }

  pub fn get_focused_element() -> napi::Result<Option<AxNode>> {
    get_accessibility_tree(None, None)
  }

  pub fn get_permissions() -> napi::Result<PermissionState> {
    Ok(PermissionState { screen: true, accessibility: true, input: true })
  }
  pub fn request_permission(_kind: String) -> napi::Result<PermissionState> {
    get_permissions()
  }
}

#[cfg(target_os = "macos")]
mod platform {
  use super::*;

  pub fn list_windows() -> napi::Result<Vec<WindowInfo>> { Ok(vec![]) }
  pub fn capture_screen(display_id: Option<i32>) -> napi::Result<CaptureResult> {
    let monitors = xcap::Monitor::all().map_err(super::xcap_err)?;
    let monitor = match display_id {
      Some(id) => monitors
        .into_iter()
        .find(|m| m.id().unwrap_or(0) as i32 == id),
      None => monitors.into_iter().next(),
    };
    let monitor = match monitor {
      Some(m) => m,
      None => return Err(napi::Error::from_reason("no monitor found")),
    };
    let img = monitor.capture_image().map_err(super::xcap_err)?;
    let (w, h) = (img.width() as i32, img.height() as i32);
    let raw = img.into_raw();
    let png = super::encode_rgba_to_png(&raw, w as u32, h as u32)?;
    Ok(CaptureResult {
      png: base64::encode(&png),
      width: w,
      height: h,
      scale_factor: 1.0,
      display_id: monitor.id().unwrap_or(0) as i32,
    })
  }
  pub fn capture_window(window_id: String) -> napi::Result<CaptureResult> {
    let id: u32 = window_id
      .parse()
      .map_err(|_| napi::Error::from_reason("invalid window id"))?;
    let windows = xcap::Window::all().map_err(super::xcap_err)?;
    let win = windows.into_iter().find(|w| w.id().unwrap_or(0) == id);
    let win = match win {
      Some(w) => w,
      None => return Err(napi::Error::from_reason("window not found")),
    };
    let img = win.capture_image().map_err(super::xcap_err)?;
    let (w, h) = (img.width() as i32, img.height() as i32);
    let raw = img.into_raw();
    let png = super::encode_rgba_to_png(&raw, w as u32, h as u32)?;
    Ok(CaptureResult {
      png: base64::encode(&png),
      width: w,
      height: h,
      scale_factor: 1.0,
      display_id: 0,
    })
  }
  pub fn capture_region(rect: Rect, _display_id: Option<i32>) -> napi::Result<CaptureResult> {
    let monitors = xcap::Monitor::all().map_err(super::xcap_err)?;
    let monitor = monitors
      .into_iter()
      .next()
      .ok_or_else(|| napi::Error::from_reason("no monitor"))?;
    let full = monitor.capture_image().map_err(super::xcap_err)?;
    let fw = full.width() as u32;
    let fh = full.height() as u32;
    let raw = full.into_raw();
    let cropped = super::crop_rgba(&raw, fw, fh, rect.x as u32, rect.y as u32, rect.w as u32, rect.h as u32);
    let (w, h) = (rect.w as i32, rect.h as i32);
    let png = super::encode_rgba_to_png(&cropped, w as u32, h as u32)?;
    Ok(CaptureResult {
      png: base64::encode(&png),
      width: w,
      height: h,
      scale_factor: 1.0,
      display_id: monitor.id().unwrap_or(0) as i32,
    })
  }
  pub fn move_mouse(_x: f64, _y: f64) -> napi::Result<()> { Ok(()) }
  pub fn click(_x: f64, _y: f64, _button: &str, _count: i32) -> napi::Result<()> { Ok(()) }
  pub fn type_text(_text: String) -> napi::Result<()> { Ok(()) }
  pub fn press_key(_key: String, _modifiers: Vec<String>) -> napi::Result<()> { Ok(()) }
  pub fn scroll(_dx: f64, _dy: f64) -> napi::Result<()> { Ok(()) }
  pub fn get_accessibility_tree(
    _window_id: Option<String>,
    _max_depth: Option<i32>,
  ) -> napi::Result<Option<AxNode>> {
    Ok(None)
  }
  pub fn get_focused_element() -> napi::Result<Option<AxNode>> { Ok(None) }
  pub fn get_permissions() -> napi::Result<PermissionState> {
    Ok(PermissionState { screen: true, accessibility: false, input: false })
  }
  pub fn request_permission(_kind: String) -> napi::Result<PermissionState> {
    Ok(PermissionState { screen: true, accessibility: false, input: false })
  }
}

#[cfg(target_os = "linux")]
mod platform {
  use super::*;

  pub fn list_windows() -> napi::Result<Vec<WindowInfo>> { Ok(vec![]) }
  pub fn capture_screen(_display_id: Option<i32>) -> napi::Result<CaptureResult> {
    Err(napi::Error::from_reason("Linux capture requires X11/Wayland portal"))
  }
  pub fn capture_window(_window_id: String) -> napi::Result<CaptureResult> {
    Err(napi::Error::from_reason("Linux capture not yet implemented"))
  }
  pub fn capture_region(_rect: Rect, _display_id: Option<i32>) -> napi::Result<CaptureResult> {
    Err(napi::Error::from_reason("Linux capture not yet implemented"))
  }
  pub fn move_mouse(_x: f64, _y: f64) -> napi::Result<()> { Ok(()) }
  pub fn click(_x: f64, _y: f64, _button: &str, _count: i32) -> napi::Result<()> { Ok(()) }
  pub fn type_text(_text: String) -> napi::Result<()> { Ok(()) }
  pub fn press_key(_key: String, _modifiers: Vec<String>) -> napi::Result<()> { Ok(()) }
  pub fn scroll(_dx: f64, _dy: f64) -> napi::Result<()> { Ok(()) }
  pub fn get_accessibility_tree(
    _window_id: Option<String>,
    _max_depth: Option<i32>,
  ) -> napi::Result<Option<AxNode>> {
    Ok(None)
  }
  pub fn get_focused_element() -> napi::Result<Option<AxNode>> { Ok(None) }
  pub fn get_permissions() -> napi::Result<PermissionState> {
    Ok(PermissionState { screen: false, accessibility: false, input: false })
  }
  pub fn request_permission(_kind: String) -> napi::Result<PermissionState> {
    Ok(PermissionState { screen: false, accessibility: false, input: false })
  }
}

#[napi]
pub fn ping() -> Result<String> {
  Ok("pong".to_string())
}

#[napi]
pub fn list_windows() -> Result<Vec<WindowInfo>> {
  platform::list_windows()
}

#[napi]
pub fn capture_screen(display_id: Option<i32>) -> Result<CaptureResult> {
  platform::capture_screen(display_id)
}

#[napi]
pub fn capture_window(window_id: String) -> Result<CaptureResult> {
  platform::capture_window(window_id)
}

#[napi]
pub fn capture_region(rect: Rect, display_id: Option<i32>) -> Result<CaptureResult> {
  platform::capture_region(rect, display_id)
}

#[napi]
pub fn move_mouse(x: f64, y: f64) -> Result<()> {
  platform::move_mouse(x, y)
}

#[napi]
pub fn click(x: f64, y: f64, button: Option<String>, count: Option<i32>) -> Result<()> {
  platform::click(x, y, button.as_deref().unwrap_or("left"), count.unwrap_or(1))
}

#[napi]
pub fn type_text(text: String) -> Result<()> {
  platform::type_text(text)
}

#[napi]
pub fn press_key(key: String, modifiers: Option<Vec<String>>) -> Result<()> {
  platform::press_key(key, modifiers.unwrap_or_default())
}

#[napi]
pub fn scroll(dx: f64, dy: f64) -> Result<()> {
  platform::scroll(dx, dy)
}

#[napi]
pub fn get_accessibility_tree(window_id: Option<String>, max_depth: Option<i32>) -> Result<Option<AxNode>> {
  platform::get_accessibility_tree(window_id, max_depth)
}

#[napi]
pub fn get_focused_element() -> Result<Option<AxNode>> {
  platform::get_focused_element()
}

#[napi]
pub fn get_permissions() -> Result<PermissionState> {
  platform::get_permissions()
}

#[napi]
pub fn request_permission(kind: String) -> Result<PermissionState> {
  platform::request_permission(kind)
}
