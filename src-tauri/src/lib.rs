pub mod app;
pub mod engine;
pub mod model;
pub mod paths;

#[cfg(test)]
mod tests;

pub fn run() {
    app::run();
}
