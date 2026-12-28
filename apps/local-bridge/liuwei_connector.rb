# encoding: UTF-8
# 六维工作流平台 SketchUp 连接插件，由本机小助手安装。
# 只收发指令、导图和保存；建模逻辑由 Codex 或 CAD2SU 负责，不与 cad2su_bridge 冲突。
require 'json'
require 'fileutils'
require 'stringio'

module LiuweiConnector
  extend self

  DIR = File.join(ENV['LOCALAPPDATA'].to_s.encode('UTF-8').tr('\\', '/'), 'LiuweiHelper', 'sketchup')
  VIEWS = {
    'iso' => [[-1, -1, 0.9], [0, 0, 1]], 'iso_back' => [[1, 1, 0.9], [0, 0, 1]], 'top' => [[0, 0, 1], [0, 1, 0]],
    'front' => [[0, -1, 0], [0, 0, 1]], 'back' => [[0, 1, 0], [0, 0, 1]], 'left' => [[-1, 0, 0], [0, 0, 1]], 'right' => [[1, 0, 0], [0, 0, 1]]
  }.freeze
  NAMES = { 'iso' => '轴测', 'iso_back' => '背面轴测', 'top' => '俯视', 'front' => '前视', 'back' => '后视', 'left' => '左视', 'right' => '右视' }.freeze

  def boot
    return if @timer
    FileUtils.mkdir_p(DIR)
    @beat = 0
    @timer = UI.start_timer(0.5, true) { tick }
  end

  def tick
    return if @busy # 执行中弹出对话框时计时器仍会触发
    @busy = true
    begin
      alive if (@beat += 1) % 6 == 1
      Dir.glob(File.join(DIR, "req-#{Process.pid}-*.json")).sort.each { |f| handle(f) }
    rescue StandardError => e
      puts "六维连接插件：#{e.message}"
    ensure
      @busy = false
    end
  end

  def alive
    m = Sketchup.active_model
    write(File.join(DIR, "alive-#{Process.pid}.json"), pid: Process.pid, version: "SketchUp 20#{Sketchup.version.to_i}", path: m ? m.path : '')
  end

  def write(path, data)
    File.write("#{path}.tmp", JSON.generate(data), encoding: 'UTF-8')
    File.rename("#{path}.tmp", path)
  end

  def handle(file)
    req = JSON.parse(File.read(file, encoding: 'UTF-8'))
    File.delete(file)
    out = begin
      { ok: true, result: run(req) }
    rescue StandardError, ScriptError, SystemStackError => e
      { ok: false, error: "#{e.class}: #{e.message}\n#{Array(e.backtrace).grep(/建模代码/).first(5).join("\n")}".strip }
    end
    write(file.sub('req-', 'res-'), out)
    alive
  end

  def run(req)
    return start(req) if req['cmd'] == 'start'
    # 只动本任务的模型，不碰设计师自己打开的文件
    raise '当前打开的不是本任务的模型，请先调用 sketchup_start' unless same?(Sketchup.active_model.path, req['model'])
    case req['cmd']
    when 'ruby' then ruby(req['code'].to_s)
    when 'look' then look(req['view'], req['file'], 1280, 800)
    when 'finish' then finish(req['folder'])
    else raise "不认识的指令 #{req['cmd']}"
    end
  end

  def same?(a, b)
    a.to_s.tr('\\', '/').casecmp?(b.to_s)
  end

  def start(req)
    m = Sketchup.active_model
    return stats if m && same?(m.path, req['model'])
    raise 'SketchUp 里有没保存的模型，请设计师先保存或关闭它' if m && m.modified? && m.entities.length.positive?
    existing = File.exist?(req['model'])
    source = existing ? req['model'] : req['base']
    if source
      raise "打不开模型 #{File.basename(source)}" unless Sketchup.open_file(source)
    else
      Sketchup.file_new
      # 模板里自带的人物等物件不要带进成果
      Sketchup.active_model.entities.clear!
    end
    m = Sketchup.active_model
    raise '模型保存失败' unless existing || m.save(req['model'])
    m.options['UnitsOptions']['LengthUnit'] = 2 # 毫米
    stats
  end

  def ruby(code)
    m = Sketchup.active_model
    old = $stdout
    $stdout = out = StringIO.new
    m.start_operation('六维建模', true)
    begin
      value = TOPLEVEL_BINDING.dup.eval(code, '建模代码')
      m.commit_operation
    rescue StandardError, ScriptError, SystemStackError
      m.abort_operation
      raise
    ensure
      $stdout = old
    end
    stats.merge(value: value.inspect[0, 2000], output: out.string[0, 6000])
  end

  def stats
    m = Sketchup.active_model
    b = m.bounds
    size = m.entities.length.zero? ? [0, 0, 0] : [b.width, b.height, b.depth].map { |l| l.to_mm.round }
    { groups: m.entities.grep(Sketchup::Group).length, components: m.entities.grep(Sketchup::ComponentInstance).length,
      loose_faces: m.entities.grep(Sketchup::Face).length, size_mm: size, tags: m.layers.map(&:name), scenes: m.pages.map(&:name) }
  end

  def look(name, file, width, height)
    m = Sketchup.active_model
    view = m.active_view
    page = m.pages[name.to_s]
    if page
      view.camera = page.camera
    elsif VIEWS[name]
      dir, up = VIEWS[name]
      c = m.bounds.center
      d = [m.bounds.diagonal, 1.m].max * 2
      eye = Geom::Point3d.new(*[c.x, c.y, c.z].zip(dir).map { |p, v| p + v * d })
      view.camera = Sketchup::Camera.new(eye, c, Geom::Vector3d.new(*up), name.start_with?('iso'))
      view.zoom_extents
    end
    raise '导图失败' unless view.write_image(filename: file, width: width, height: height, antialias: true)
    { file: file }
  end

  # 白模图：每个已保存的场景各一张；没有场景时导出标准角度
  def finish(folder)
    m = Sketchup.active_model
    raise '模型是空的，还不能提交' if m.entities.length.zero?
    raise '模型保存失败' unless m.save(m.path)
    ro = m.rendering_options
    camera = m.active_view.camera
    mode = ro['RenderMode']
    names = m.pages.map(&:name)
    files = (names.empty? ? %w[iso iso_back top front] : names.first(20)).each_with_index.map do |n, i|
      file = File.join(folder, format('白模 %02d %s.png', i + 1, (NAMES[n] || n).gsub(/[<>:"\/\\|?*\x00-\x1f]/, '_')))
      ro['RenderMode'] = 5 # 单色，即白模
      look(n, file, 1920, 1080)
      file
    end
    { files: [m.path] + files }
  ensure
    if ro
      ro['RenderMode'] = mode
      m.active_view.camera = camera
    end
  end
end

LiuweiConnector.boot
